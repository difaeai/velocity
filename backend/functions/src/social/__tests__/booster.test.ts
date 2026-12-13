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
  csvRow,
  nearest,
  parseConnections,
  routeOf,
  scorePerson,
  words,
  type Ask,
  type BoosterPerson,
} from '../booster';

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
    const spoken: BoosterPerson = { ...atGoogle, source: 'desk', how: 'You have spoken to them on WhatsApp' };
    expect(scorePerson(spoken, internship)).toBeGreaterThan(scorePerson(atGoogle, internship));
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
