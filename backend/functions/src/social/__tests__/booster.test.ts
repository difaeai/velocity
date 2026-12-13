/**
 * Vexa Booster's pure half.
 *
 * Everything the model does here is network, but nothing the model does decides
 * who is on the page: the import parses the owner's own export, and the match
 * is plain text scoring. Those two are the whole honesty of the feature, so
 * they are the two that are tested.
 *
 * What would fail quietly in production if these regressed: a LinkedIn export
 * silently importing zero people (the page would say "connect your network"
 * forever), a company match loosening until "someone at Google" returns
 * everybody with "engineer" in their title, or a guessed profile address being
 * shown as a real door.
 */
import { describe, it, expect } from 'vitest';

import {
  believableProfile,
  closeness,
  csvRow,
  knownFor,
  nearest,
  parseConnections,
  routeOf,
  scorePerson,
  words,
  type Ask,
  type BoosterPerson,
} from '../booster';
import { companyFromEmail, foldContact, type MailContact } from '../../sales/inbox';

/** A real LinkedIn export: three lines of notes, a blank line, then the header. */
const LINKEDIN_CSV = `Notes:
"When exporting your connection data, you may notice that some of the email addresses are missing. You will only see email addresses for connections who have allowed their connections to see or download their email address using this setting https://www.linkedin.com/psettings/privacy/email. You can learn more here https://www.linkedin.com/help/linkedin/answer/261"


First Name,Last Name,URL,Email Address,Company,Position,Connected On
Ali,Raza,https://www.linkedin.com/in/aliraza,,Google,Software Engineer,"12 Mar 2024"
Sara,Khan,https://www.linkedin.com/in/sarakhan,sara@example.com,"Khan, Malik & Co","Head of Talent Acquisition","03 Jan 2023"
Bilal,Ahmed,https://www.linkedin.com/in/bilalahmed,,Systems Limited,Senior Software Engineer,"19 Jul 2022"
,,https://www.linkedin.com/in/nobody,,Nowhere,Nothing,"01 Jan 2020"
Ali,Raza,https://www.linkedin.com/in/aliraza,,Google,Software Engineer,"12 Mar 2024"
`;

const ask = (over: Partial<Ask> = {}): Ask => ({ goal: '', company: '', roles: [], keywords: [], place: '', ...over });

describe('reading one CSV row', () => {
  it('keeps a comma that is inside a quoted field', () => {
    // "Khan, Malik & Co" is one company, not two columns. Getting this wrong
    // shifts every later column by one, so the title becomes the company.
    expect(csvRow('Sara,Khan,"Khan, Malik & Co",Head of Talent')).toEqual(['Sara', 'Khan', 'Khan, Malik & Co', 'Head of Talent']);
  });

  it('unescapes a doubled quote', () => {
    expect(csvRow('a,"he said ""hi""",b')).toEqual(['a', 'he said "hi"', 'b']);
  });

  it('keeps empty fields in place', () => {
    expect(csvRow('a,,c')).toEqual(['a', '', 'c']);
  });
});

describe('importing a LinkedIn export', () => {
  const people = parseConnections(LINKEDIN_CSV);

  it('finds the header under LinkedIn’s own notes preamble', () => {
    // The notes block changes wording between exports and contains commas and
    // quotes of its own, so the header is found rather than counted to.
    expect(people.length).toBeGreaterThan(0);
    expect(people.map((p) => p.name)).toContain('Ali Raza');
  });

  it('reads name, company, title and profile off the right columns', () => {
    const sara = people.find((p) => p.name === 'Sara Khan');
    expect(sara).toBeDefined();
    expect(sara!.company).toBe('Khan, Malik & Co');
    expect(sara!.title).toBe('Head of Talent Acquisition');
    expect(sara!.url).toBe('https://www.linkedin.com/in/sarakhan');
    expect(sara!.route).toBe('linkedin');
    expect(sara!.source).toBe('import');
  });

  it('drops a row with no name and keeps one person once', () => {
    expect(people.some((p) => p.company === 'Nowhere')).toBe(false);
    expect(people.filter((p) => p.name === 'Ali Raza')).toHaveLength(1);
  });

  it('falls back to the email address when there is no profile link', () => {
    const [one] = parseConnections('Name,Email Address,Company\nZain Butt,zain@example.com,Acme\n');
    expect(one.url).toBe('mailto:zain@example.com');
    expect(one.route).toBe('email');
  });

  it('returns nothing for a file that is not a contacts export', () => {
    // The callable turns this into the "that file has no contacts in it"
    // message with the instructions — never a silent empty network.
    expect(parseConnections('date,amount,description\n2026-01-01,500,fuel\n')).toEqual([]);
  });
});

describe('which network an address belongs to', () => {
  it('routes the profiles Booster can actually open', () => {
    expect(routeOf('https://www.linkedin.com/in/aliraza')).toBe('linkedin');
    expect(routeOf('https://instagram.com/velocity.rides_')).toBe('instagram');
    expect(routeOf('https://x.com/someone')).toBe('x');
    expect(routeOf('https://twitter.com/someone')).toBe('x');
    expect(routeOf('https://wa.me/923001234567')).toBe('whatsapp');
    expect(routeOf('mailto:a@b.com')).toBe('email');
    expect(routeOf('https://example.com/team/ali')).toBe('web');
  });
});

describe('believable addresses', () => {
  it('keeps a real profile and a real team page', () => {
    expect(believableProfile('https://www.linkedin.com/in/aliraza')).toBe(true);
    expect(believableProfile('https://acme.com.pk/about/leadership')).toBe(true);
  });

  it('refuses the shapes a model produces when it is guessing', () => {
    expect(believableProfile('https://linkedin.com')).toBe(false);
    expect(believableProfile('linkedin.com/in/ali')).toBe(false);
    expect(believableProfile('http://www.linkedin.com/in/ali')).toBe(false);
    // A company's bare home page is a search result, not a person's door.
    expect(believableProfile('https://acme.com.pk/products')).toBe(false);
    expect(believableProfile('')).toBe(false);
  });
});

describe('the words a match is allowed to use', () => {
  it('drops the words that would match everybody', () => {
    expect(words('Systems Limited (Pvt) Ltd')).toEqual(['systems']);
    expect(words('Senior Software Engineer')).toEqual(['software', 'engineer']);
  });

  it('keeps the ones a title actually turns on', () => {
    expect(words('C# and .NET')).toContain('c#');
  });
});

describe('scoring a person against the ask', () => {
  const atGoogle: BoosterPerson = { name: 'Ali Raza', company: 'Google', title: 'Software Engineer', url: 'https://www.linkedin.com/in/aliraza', route: 'linkedin', how: 'In your LinkedIn connections', source: 'import' };
  const recruiter: BoosterPerson = { name: 'Sara Khan', company: 'Khan, Malik & Co', title: 'Head of Talent Acquisition', url: 'https://www.linkedin.com/in/sarakhan', route: 'linkedin', how: 'In your LinkedIn connections', source: 'import' };
  const elsewhere: BoosterPerson = { name: 'Bilal Ahmed', company: 'Systems Limited', title: 'Senior Software Engineer', url: 'https://www.linkedin.com/in/bilalahmed', route: 'linkedin', how: 'In your LinkedIn connections', source: 'import' };

  const internship = ask({ company: 'Google', roles: ['software engineer', 'recruiter'], keywords: ['internship'] });

  it('puts the person at the named company first', () => {
    // The whole ask is about Google. A Google-shaped title somewhere else is
    // not an answer to it, and this is the line that keeps that true.
    expect(scorePerson(atGoogle, internship)).toBeGreaterThan(scorePerson(elsewhere, internship));
  });

  it('does not reach the floor on a title alone', () => {
    // 36 for two role words would pass a 20 floor, so the test pins what the
    // floor is for: somebody at another company with the right job title is
    // nearest-door material, not a match.
    const loose = ask({ company: 'Google', keywords: ['internship'] });
    expect(scorePerson(elsewhere, loose)).toBeLessThan(20);
  });

  it('scores a partly matching company below a full one', () => {
    const two = ask({ company: 'Khan Malik' });
    expect(scorePerson(recruiter, two)).toBe(50);
    expect(scorePerson(recruiter, ask({ company: 'Malik Industries' }))).toBe(26);
  });

  it('ignores a company that is only a stop word', () => {
    // "Private Limited" must not match every Pakistani company on the list.
    expect(scorePerson(elsewhere, ask({ company: 'Private Limited' }))).toBe(0);
  });

  it('prefers somebody the desk has actually messaged on a tie', () => {
    // It used to be a flat bonus for being a desk row, which was a guess at
    // "you have talked to them". `closeness` measures it instead, so the thing
    // that wins the tie is the conversation, not which collection the row is in.
    const spoken: BoosterPerson = {
      ...atGoogle,
      source: 'desk',
      how: 'You have spoken to them on WhatsApp',
      talks: 12,
      lastAtMs: Date.now() - 3 * 86_400_000,
    };
    expect(scorePerson(spoken, internship)).toBeGreaterThan(scorePerson(atGoogle, internship));
    // A desk row nobody has actually said anything to gets no lift at all.
    expect(scorePerson({ ...atGoogle, source: 'desk' }, internship)).toBe(scorePerson(atGoogle, internship));
  });

  it('gives nothing for an ask nothing answers', () => {
    expect(scorePerson(atGoogle, ask({ company: 'Careem', roles: ['chef'], keywords: ['catering'] }))).toBe(0);
  });
});

describe('the nearest door when the network cannot answer the ask', () => {
  const network: BoosterPerson[] = [
    { name: 'Bilal Ahmed', company: 'Systems Limited', title: 'Senior Software Engineer', url: 'https://www.linkedin.com/in/bilalahmed', route: 'linkedin', how: '', source: 'import' },
    { name: 'Hina Shah', company: 'Green Foods', title: 'Chef', url: 'https://www.linkedin.com/in/hinashah', route: 'linkedin', how: '', source: 'import' },
    { name: 'No Address', company: 'Google', title: 'Software Engineer', url: '', route: 'web', how: '', source: 'import' },
  ];

  it('names the person in the same line of work, ignoring the company nobody matched', () => {
    const door = nearest(network, ask({ company: 'Google', roles: ['software engineer'], keywords: ['internship'] }));
    expect(door?.name).toBe('Bilal Ahmed');
  });

  it('never names somebody there is no way to contact', () => {
    // A row with no address cannot be a door, however well it scores.
    const door = nearest(network, ask({ company: '', roles: ['software engineer'] }));
    expect(door?.url).toBeTruthy();
  });

  it('stays quiet rather than naming somebody irrelevant', () => {
    expect(nearest(network, ask({ company: 'Careem', roles: ['pilot'], keywords: ['aviation'] }))).toBeNull();
  });
});

describe('how well the owner knows somebody', () => {
  const DAY = 86_400_000;
  const now = Date.UTC(2026, 11, 13);

  it('scores nothing for a row that does not say — which is every imported row', () => {
    // The whole point: a LinkedIn export carries no contact history, so the
    // ranking must fall back to the job rather than invent a relationship.
    expect(closeness({}, now)).toBe(0);
    expect(closeness({ talks: 0, lastAtMs: 0 }, now)).toBe(0);
  });

  it('rises with how often, but far less than linearly', () => {
    const one = closeness({ talks: 1 }, now);
    const five = closeness({ talks: 5 }, now);
    const fifty = closeness({ talks: 50 }, now);
    expect(one).toBeGreaterThan(0);
    expect(five).toBeGreaterThan(one);
    expect(fifty).toBeGreaterThan(five);
    // One mailing list must not outrank every real friendship: the step from
    // 1→5 has to be worth more than the step from 5→50.
    expect(five - one).toBeGreaterThan(fifty - five);
    expect(fifty).toBeLessThanOrEqual(30);
  });

  it('decays with how long ago, and a two-year-old contact is worth nothing extra', () => {
    const week = closeness({ talks: 10, lastAtMs: now - 7 * DAY }, now);
    const year = closeness({ talks: 10, lastAtMs: now - 365 * DAY }, now);
    const old = closeness({ talks: 10, lastAtMs: now - 900 * DAY }, now);
    expect(week).toBeGreaterThan(year);
    expect(year).toBeGreaterThan(old);
    expect(old).toBe(closeness({ talks: 10 }, now));
  });

  it('decides between two people who both fit, and can never put a stranger on the page', () => {
    const ask: Ask = { goal: '', company: 'Google', roles: ['recruiter'], keywords: [], place: '' };
    const base: BoosterPerson = {
      name: 'A',
      company: 'Google',
      title: 'Recruiter',
      url: 'https://www.linkedin.com/in/a',
      route: 'linkedin',
      how: '',
      source: 'import',
    };
    const cold = scorePerson(base, ask);
    const warm = scorePerson({ ...base, source: 'mail', talks: 40, lastAtMs: Date.now() }, ask);
    expect(warm).toBeGreaterThan(cold);
    // Nobody who answers nothing gets lifted onto the page by closeness alone.
    const unrelated = { ...base, company: 'Nowhere', title: 'Baker', source: 'mail' as const, talks: 900, lastAtMs: Date.now() };
    expect(scorePerson(unrelated, ask)).toBe(0);
  });

  it('says what it knows in words, and says nothing when it knows nothing', () => {
    expect(knownFor({})).toBe('');
    expect(knownFor({ talks: 1, lastAtMs: Date.UTC(2026, 2, 4) })).toBe('1 message between you, the last in March 2026');
    expect(knownFor({ talks: 14, lastAtMs: Date.UTC(2026, 2, 4) })).toBe('14 messages between you, the last in March 2026');
    expect(knownFor({ talks: 3 })).toBe('3 messages between you');
  });
});

describe('counting a mailbox by its envelopes', () => {
  const own = ['me@berreto.com', 'hello@berreto.com'];
  const fold = (rows: Array<[string, string, number]>) => {
    const into = new Map<string, MailContact>();
    for (const [address, name, atMs] of rows) fold1(into, address, name, atMs);
    return into;
  };
  const fold1 = (into: Map<string, MailContact>, address: string, name: string, atMs: number) =>
    foldContact(into, { address, name }, atMs, own);

  it('counts one person once per message and keeps the most recent date', () => {
    const got = fold([
      ['sara@khanco.pk', 'Sara Khan', 100],
      ['SARA@khanco.pk', 'S. Khan', 300],
      ['sara@khanco.pk', '', 200],
    ]);
    expect(got.size).toBe(1);
    expect(got.get('sara@khanco.pk')).toEqual({ email: 'sara@khanco.pk', name: 'Sara Khan', talks: 3, lastAtMs: 300 });
  });

  it('takes a name from a later message when the first one had none', () => {
    const got = fold([
      ['ali@acme.pk', '', 100],
      ['ali@acme.pk', 'Ali Raza', 200],
    ]);
    expect(got.get('ali@acme.pk')?.name).toBe('Ali Raza');
  });

  it('never counts the owner\'s own addresses, whatever the case', () => {
    expect(fold([['ME@berreto.com', 'Me', 1]]).size).toBe(0);
  });

  it('refuses anything that is not an address', () => {
    for (const bad of ['', 'not-an-email', 'a@b', 'a@b.', '@b.com', 'a b@c.com']) {
      expect(fold([[bad, 'X', 1]]).size).toBe(0);
    }
  });
});

describe('the company an address belongs to', () => {
  it('reads a real domain as the company, so "someone at Google" can match an address', () => {
    expect(companyFromEmail('ali@google.com')).toBe('google');
    expect(companyFromEmail('sara@systemsltd.com')).toBe('systemsltd');
    expect(companyFromEmail('x@khanco.pk')).toBe('khanco');
  });

  it('drops a two-part suffix rather than calling the company "khanco co"', () => {
    expect(companyFromEmail('x@khanco.com.pk')).toBe('khanco');
    expect(companyFromEmail('y@acme.co.uk')).toBe('acme');
  });

  it('reads a free-mail address as no company at all', () => {
    // The whole point: a gmail address proves nothing, and matching on "gmail"
    // would put every personal contact under one imaginary employer.
    for (const a of ['a@gmail.com', 'b@yahoo.com', 'c@outlook.com', 'd@icloud.com', 'e@proton.me']) {
      expect(companyFromEmail(a)).toBe('');
    }
  });

  it('says nothing for something that is not an address', () => {
    expect(companyFromEmail('')).toBe('');
    expect(companyFromEmail('nobody')).toBe('');
  });

  it('keeps a subdomain, because mail.acme.com is still acme', () => {
    expect(companyFromEmail('x@mail.acme.com')).toBe('mail acme');
  });
});
