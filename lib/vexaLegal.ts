import type { Metadata } from 'next';

import { SUPPORT_ADDRESS, SUPPORT_EMAIL, SUPPORT_PHONE } from './site';
import {
  STUDIO_CREDIT_DAY_USD,
  STUDIO_PLANS,
  STUDIO_PLAN_IDS,
  STUDIO_TRIAL_HOURS,
  STUDIO_TRIAL_USD,
  STUDIO_YEAR_SAVING_USD,
  studioUsd,
} from './studio';

/**
 * Vexa's own legal documents: her privacy policy, her terms, how a workspace
 * is deleted, and her support page.
 *
 * Vexa is sold to businesses, in dollars, by card and bank transfer, and
 * connects to Meta, TikTok and Google on a customer's behalf — none of which
 * the ride app's documents are about. The owner asked for the two products to
 * read as two companies, so these are hers: /vexa/privacy, /vexa/terms,
 * /vexa/delete-account and /vexa/support. The ride app keeps /privacy, /terms,
 * /delete-account and /support, and nothing of hers links there.
 *
 * Written once here and rendered twice: as those three pages
 * (components/site/LegalDoc) and, for the privacy policy, as the section on
 * Vexa's own page. Prices come from lib/studio.ts, so a price change cannot
 * leave a wrong number in a contract. Every clause is something the code
 * actually does, and the refund terms are the same words in her terms and on
 * her support page — change one and change the other.
 */

/** The day these last changed. One date for all three, so a reader can tell at a glance. */
export const VEXA_LEGAL_EFFECTIVE = '2 January 2027';

export interface Clause {
  t: string;
  d: string;
  /** A clickable link after the text. YouTube's developer policy requires one to their terms. */
  link?: { href: string; label: string };
}

/**
 * The head tags for one of Vexa's documents. Without them the page inherits the
 * root layout's, which are the ride app's — so a shared link to Vexa's support
 * page offered to "name your fare, split the ride". Defining openGraph and
 * twitter here replaces the parent's whole object, images included.
 */
export function vexaDocMetadata(title: string, description: string, path: string): Metadata {
  const heading = `${title} — Vexa`;
  return {
    title: { absolute: heading },
    description,
    applicationName: 'Vexa',
    keywords: ['Vexa', 'social media virtual assistant', title],
    alternates: { canonical: path },
    openGraph: {
      type: 'article',
      siteName: 'Vexa',
      title: heading,
      description,
      url: path,
      images: ['/studio/opengraph-image'],
    },
    twitter: { card: 'summary_large_image', title: heading, description, images: ['/studio/opengraph-image'] },
  };
}

const PLAN_LIST = STUDIO_PLAN_IDS.map(
  (id) => `${studioUsd(STUDIO_PLANS[id].usd)} (${STUDIO_PLANS[id].name})`,
).join(', ');

/** What is held back and what never is: `ai/fiveHours.ts` on the server. */
const FIVE_HOURS = `What you ask Vexa to do yourself is counted five hours at a time, from the first thing you ask; your daily posts and replies are not part of it. When those five hours are used up she tells you when she can go on, or goes on at once with credits. A credit costs ${studioUsd(STUDIO_CREDIT_DAY_USD)}, is used by itself when it is needed, and stays on your balance until then.`;

export const VEXA_PRIVACY: Clause[] = [
  {
    t: 'Who you are dealing with',
    d: 'Vexa is operated by Berreto (Private) Limited, the company behind Velocity Rides, registered with the Securities and Exchange Commission of Pakistan. It is the company responsible for the data described here. Write to business@velocityrides.app about anything on this page.',
  },
  {
    t: 'What you give us',
    d: 'Your email address, your business name and a short description of your business, its customers, market and language. If you pay, the transaction ID or the receipt screenshot you send.',
  },
  {
    t: 'Facebook & Instagram',
    d: 'When you connect your accounts with Facebook Login we receive an access token for the Facebook Page and Instagram professional account you choose, and — only if you connect the ads desk — your Meta ad account. We use them only to do what you ask: publish the posts and reels the service makes, read and answer comments on them, read your posts’ performance and your profile to improve future posts, and create, read and manage the ad campaigns you approve. Tokens are stored encrypted on our servers and are never shown to anyone, including you.',
  },
  {
    t: 'Threads',
    d: 'Threads is a separate sign-in on its own app, not part of the Facebook one. It asks for four permissions and no more: threads_basic, which Meta requires and no app can drop; threads_content_publish, to post the pieces you approved; and threads_read_replies and threads_manage_replies, so the replies on your own posts reach your Comments page and your answer goes back. We store your Threads username, the ID Threads issues for our app, and an access token, which lasts sixty days and is renewed in the background so you are not asked to sign in again. We deliberately do not ask for the insights permission, so we never read your post statistics, and we read no feed, no other account and no private message.',
  },
  {
    t: 'TikTok',
    d: 'Continue with TikTok allows two things: your basic profile, and posting videos. We store your display name, profile picture, @username, the user ID TikTok issues for our app, and an access token, so we can show which account is connected and post for you. Each time you open the Post to TikTok screen we read your account’s posting options (the privacy levels open to you, whether comments, Duet and Stitch are on, and the longest video you can post); we show them there and do not keep them. We send TikTok only the video you are looking at, with the title, privacy, interaction and commercial-content choices you made on that screen, and only after you press Post to TikTok. We keep TikTok’s answer for that post so we can show you the result. We do not read your followers, your messages, your other videos or their statistics.',
  },
  {
    t: 'TikTok Ads',
    d: 'Only if you connect it: we receive an access token for the ad accounts you allow and store the name, ID and currency of the one you choose. It is used to upload the video for an ad and to create, read and manage the campaigns you approve, including their spend, clicks and impressions. The token is stored encrypted.',
  },
  {
    t: 'Pinterest',
    d: 'Only if you connect it: Continue with Pinterest gives us an access token and a refresh token for your own Pinterest account. We read your account — your username and profile picture — to show you which account is connected, and your boards, so you can choose which board a Pin goes on. We create Pins you have approved: the picture or video, the title, the description and the link you saw on the screen, on the board you picked, and only after you press the button. We read how those Pins performed so your report can show it. We read nobody else’s Pins or boards, we do not read your followers or your messages, and we build no audience from anything Pinterest tells us. Tokens are stored encrypted and you can disconnect at any time, here or in your Pinterest settings.',
  },
  {
    t: 'LinkedIn',
    d: 'Continue with LinkedIn gives us an access token. Your name and picture come from LinkedIn’s own sign-in details, so the card can show whose account is connected. We ask to see the company Pages you administer, so you can choose which one the team posts as, and to post — either as that Page or, if you have no Page and say so, as you. The business side of each piece goes out there; nothing else does. We read no feed, no connections and no private message. LinkedIn only allows an app access sixty days at a time and gives us no way to renew it quietly, so twice a year the card turns red and asks you for one more sign-in — that is LinkedIn’s rule, not ours. Advertising is separate: the ad permissions are only ever asked for once LinkedIn has granted this app its Advertising API, and until then they are not requested at all.',
  },
  {
    t: 'X',
    d: 'Only if you connect it: X lets us post your pieces there and, if you connect X Ads, create, read and manage the campaigns you approve on the ad account you choose. We store your name and picture on X, your account’s ID and how many followers you have. We do not read your feed or your messages. The access is stored encrypted, and you can withdraw it at any time here or in your X settings.',
  },
  {
    t: 'Google Ads',
    d: 'Only if you connect it: we receive a Google refresh token for the Google Ads accounts you allow and store the name, ID and currency of the one you choose. It is used to read that account — its campaigns, their spend, clicks, conversions and the names of your own conversion actions, so your report can be judged on sales rather than clicks — and, for the campaigns Vexa creates at your instruction, to create, pause and end campaigns, ad groups and ads in it inside the daily limit you set. We read no other Google data, touch no other Google product, and never change your billing. The token is stored encrypted, and you can withdraw it at any time here or at myaccount.google.com/permissions.',
  },
  {
    t: 'Google and YouTube API Services',
    d: 'Connecting Google uses Google’s own APIs, so by connecting it you also agree to the YouTube Terms of Service (youtube.com/t/terms) and the Google Privacy Policy (policies.google.com/privacy). With your consent we request these permissions and no others: youtube.upload, to publish videos you approved to your own channel; youtube.force-ssl, to read the comments on those videos, post your replies to them and read those videos’ own statistics for your report; adwords, to read the one Google Ads account you pick and to create, pause and end the campaigns Vexa makes for you on it — the Google Ads API publishes one scope only, with no read-only variant, so reading your figures and creating a campaign are the same permission; and userinfo.email with openid, to know which Google account is connected. We use this data only for those features. We do not sell it, do not pass it to data brokers or advertisers, and never use it to develop, improve or train any artificial intelligence or machine learning model, or send it to a third-party AI service for that purpose. We never change your billing, payment methods, account access or account settings, and a Google Ads campaign you made yourself is read and never written.',
  },
  {
    t: 'The sales agent and your mailbox',
    d: 'If you use it, we store the businesses it finds (from public maps and websites) and the emails it writes. If you connect a mailbox, its app password is stored encrypted and used only to send the emails you approved and the follow-ups you allowed, and to read replies from the businesses it wrote to. The inbox is opened read-only: only messages from those businesses are read, nothing is marked read, moved or deleted, and we keep the text of their reply so an answer can be drafted for you.',
  },
  // social/closer.ts, agents/whatsapp.ts and agents/calls.ts.
  {
    t: 'WhatsApp and phone calls with your customers',
    d: 'Only if you set them up. When you connect your own WhatsApp Business number, Vexa answers the people who write to it; when you buy AI phone calls, she phones your leads. We keep their names and numbers, the latest messages of each chat, the lists you upload with your word that those people asked to hear from you, and of a call its length, its outcome and what was said, as text and not as sound. Messages pass through Meta and calls through Twilio, and Google Gemini works out the answers, or Groq when Gemini cannot answer a message. The access to your number is stored encrypted and is deleted when you disconnect it.',
  },
  {
    t: 'Your private chats',
    d: 'We store your questions, Vexa’s replies and the work you request from a chat so you can resume it. Recent messages in the selected chat and your business brief are used to answer follow-ups. Team meetings also save transcripts, replies and each agent’s notes so they can refer to earlier decisions. If you dictate a message, your device’s speech service transcribes it. For Go Viral campaigns, our distribution team can review the submitted public reel, brand brief and generated versions before posting. Vexa account deletion includes the private meeting and campaign records.',
  },
  // social/ownMedia.ts and social/voiceClone.ts; the numbers of a voice: apps/vexa/src/myVoice.ts.
  {
    t: 'Your own pictures, videos and voice',
    d: 'The pictures, clips and voice recordings you add in My media are used only in what Vexa makes for you. They stay in your workspace until you remove them or your account is deleted. If you let Vexa learn your voice, your phone does it, from up to 15 seconds of one recording; we keep a copy of those seconds until you choose another recording or your account is deleted. The 256 numbers it works out stay on the phone, and our servers get only the finished voice of each reel.',
  },
  // social/safety.ts, called from ownMedia.ts, pipeline.ts and ads.ts.
  {
    t: 'How pictures and videos are checked',
    d: 'Before a picture or video of yours goes into a post, reel or ad, and before the finished piece can go out, Google Cloud Vision checks it for sexual content and violence. Of a video it gets one picture for every two seconds. On your uploads it also reads the words, and Google Gemini judges them, or Groq when Gemini cannot answer. On pictures it also looks for a face, because Vexa does not use photos of recognisable people; it does not tell us who anybody is. What does not pass is not used. We keep the result and its date, and for files in My media that you confirmed your right to use them. By Google’s rules for this service it neither stores these pictures nor trains its models with them.',
    link: { href: 'https://docs.cloud.google.com/vision/docs/data-usage', label: 'How Google handles the pictures it checks' },
  },
  // refuseUnsafe in social/workspace.ts, studio/report.ts and social/safetyReports.ts.
  {
    t: 'What Vexa refuses, and what you report',
    d: 'There are things Vexa does not write: anything sexual about a child, undressing a real person, sexual material, hatred, or help to hurt yourself or somebody else. What you type or say to her is checked for these first. When she refuses, we keep up to the first 500 characters of that request, which rule it broke, the time and the part of Vexa it came from. In Chrome that can be something her microphone only overheard. If you press Report this answer in the app, we get the answer, the reason you chose and what you wrote about it. If you press Report unsafe content on a post, we get its caption and its opening line. We use all of this only to stop misuse and to make Vexa safer, and delete it within 30 days after your account is deleted.',
  },
  // Vexa in Chrome: apps/vexa/extension, and studio/agent.ts, agentDesk.ts and chat.ts on the server.
  {
    t: 'Vexa in Chrome: what she reads',
    d: 'If you add our Chrome extension, Vexa can work on the page you have open. When you tell her something, or she hears somebody speak while she is listening, she reads that page: its address, its title, the text on the screen and a little below it, the names of its buttons and links, and what is already written in its boxes. She reads it again after each step she takes, reads the sites she opens for you, and looks once more when work you left with her finishes later. Names, comments and messages of other people are read too if they are on the screen, WhatsApp chats among them when you ask her to work there. When you ask her to work in a shop you run, that includes the names, addresses, phone numbers and orders of your customers shown there. Boxes marked as asking for a password, a PIN, a one-time code or a card number are neither read nor filled in; if a site does not mark such a box, she can take it for an ordinary one. The rest of the time she reads nothing, even while her picture is on the page.',
  },
  {
    t: 'Vexa in Chrome: your voice',
    d: 'The microphone is used only after you press Vexa’s button and allow it in Chrome. Chrome’s own speech recognition turns what it hears into words, and for that the sound goes to Google. It hears anybody near the microphone, not only you. Our servers get the words, never the sound. While she talks and works she goes on listening, so that you can cut in or say stop. While she waits for you she closes the microphone after a minute in which nobody speaks. In Talking mode, which starts only when you press that button, it stays open between your sentences and closes after ten such minutes. You can close it yourself at any time: end Talking mode, or press Close. Her answers are read aloud by Chrome’s voices. Some of those are made on Google’s computers, so the words of an answer can go to Google too.',
  },
  {
    t: 'Vexa in Chrome: a video you want her to learn from',
    d: 'When you ask her to learn from a video, or to make a post like one, she plays it from the start, without a sound, where it is, for 90 seconds at most. While it plays, the extension makes a small copy of the video and its sound. Where a site does not allow that, it takes one picture a second of the part of the page the video is in, so something lying over the video is on the picture. The copy goes to our servers and from there to Google Gemini, which describes how the video is built. The description and the video’s address are kept in your workspace. The copy is not: it is deleted as soon as our server has read it, and one that was sent for nothing, because you stopped her or the connection broke, within about a day. She does this only when you ask, and never watches by herself. For a video on YouTube only its address is sent.',
  },
  {
    t: 'Vexa in Chrome: where it goes',
    d: 'The page, your words and the steps she has taken go to our servers. From there they go to Google Gemini, which works out the next step, together with the last messages of that chat, your business brief and what is on your desk. When Gemini cannot answer, the same goes to Groq instead. We use it only to do what you asked. We do not sell it or pass it to advertisers or data brokers. Vexa in Chrome’s use of the information it receives will adhere to the Chrome Web Store User Data Policy, including the Limited Use requirements.',
  },
  {
    t: 'Vexa in Chrome: what is kept',
    d: 'Your question, her answer and what she did for it are kept with your Vexa chats, the same ones the phone app and our website show, until your account is deleted: the pages she opened, the buttons she pressed, what she wrote into boxes and the work she gave your team. So a name, an address or a phone number she typed for you stands there, and an answer can repeat something from the page. The page itself is not kept, and neither is anything she decides was not meant for her, unless it was something she refuses (see What Vexa refuses, and what you report). If an answer from the AI arrives broken, up to 600 characters of it go into our error log. Our servers also note the time and internet address (IP) of requests, and count sign-in attempts from one address. You sign in on our website, with Google or with your email and password, so no password reaches the extension. The sign-in and the language you choose stay in Chrome on your computer until you press Sign out or remove the extension. Web pages cannot read it, but anybody using your Chrome can use Vexa as you, so sign out on a shared computer.',
  },
  {
    t: 'Market analysis',
    d: 'Anything you type about your business, and the public pages you give us links to, are read to analyse your market and are kept in your workspace.',
  },
  {
    t: 'The pricing timer',
    d: 'Each visitor gets their own time at the current price. To count it we store when it started against your account if you are signed in, and otherwise against a one-way hash of your IP address. We do not store the address itself or use the hash for anything else.',
  },
  {
    t: 'How the writing is done',
    d: 'Your business description, what you tell us, your posts’ text, the replies your leads send and public market information are sent to Google Gemini, or to Groq when Gemini cannot answer, to write, check and plan content. We do not send rider or driver data, and we do not sell your data.',
  },
  {
    t: 'Paying',
    d: 'Card payments are taken by Stripe on Stripe’s own page — we never see, handle or store your card number, and no card is kept on file to be charged again. If you pay by bank transfer, what we keep is the transaction ID or the screenshot you upload as proof. If you buy in the phone app, Apple or Google takes the payment; we get the number of the purchase, what was bought and when, never your card.',
  },
  {
    t: 'What you can switch off',
    d: 'Disconnect an account at any time from Connected accounts, which deletes its stored token; the account’s name and picture stay in your workspace until the workspace is deleted. You can also remove our app from Facebook at Settings → Business Integrations, and from the connected apps in your TikTok settings.',
  },
  {
    t: 'YouTube waits for you',
    d: 'Nothing reaches your YouTube channel unless you approved that item. Every video is approved in your workspace before it is uploaded — the file, the title, the description and whether it is public — and every reply to a YouTube comment is sent by you pressing Send on that reply. The setting that lets the rest of the desk post and reply on its own does not apply to YouTube: those always wait, whatever it says. You keep final control of what is on your channel.',
  },
  {
    t: 'YouTube, and the seven days',
    d: 'Everything we hold that came from the YouTube API is deleted within 7 calendar days of you disconnecting YouTube in Connected accounts, asking us to delete your data, or deleting your account or workspace, whichever comes first — in practice the moment you disconnect: the channel’s name, handle, id, followers and picture are cleared, every comment read from it is deleted, and the video id and link are removed from every piece in your workspace. What stays is your own work — the piece, its picture or video file and its date — and the video itself on your own channel, which only you can take down. You can also withdraw our access yourself at myaccount.google.com/permissions, which stops it at once.',
  },
  {
    t: 'Deleting everything',
    d: 'In the phone app, open Profile and choose Delete my account: your workspace and everything in it is deleted at once. Or email business@velocityrides.app from the address you signed up with, and we delete it for you. Either way, all of it is gone within 30 days — within 7 days for anything that came from the YouTube API — except records the law requires us to keep, such as the amount and date of a payment, without your name.',
  },
  {
    t: 'Who else sees it',
    d: 'Google Firebase (hosting and storage), Google Gemini (writing, research and Vexa in Chrome), Google Cloud Vision (the check of pictures and videos), Groq (the same writing and Vexa in Chrome, when Gemini cannot answer), Google (YouTube, Google Ads, purchases in the Android app and the speech service in Chrome), Meta (Facebook, Instagram, Threads and WhatsApp), TikTok (posting and ads), X (posting and ads), LinkedIn (posting), Pinterest (Pins), Twilio (phone calls), Apple (purchases in the iPhone app) and Stripe (card payments). Each has its own privacy policy: firebase.google.com/support/privacy, policies.google.com/privacy, groq.com/privacy-policy, facebook.com/privacy/policy, tiktok.com/legal/privacy-policy, x.com/en/privacy, linkedin.com/legal/privacy-policy, policy.pinterest.com/privacy-policy, twilio.com/en-us/legal/privacy, apple.com/legal/privacy and stripe.com/privacy.',
  },
  {
    t: 'Keeping it safe',
    d: 'Access tokens and mailbox passwords are stored encrypted on our servers, and your workspace is readable only by the account that owns it. No system is perfectly secure, but nothing here is shared with anyone outside the companies named above.',
  },
  {
    t: 'Children',
    d: 'Vexa is for businesses and for people aged 18 and over. We do not knowingly collect anything from children.',
  },
  {
    t: 'Changes',
    d: `When this policy changes we revise the date above, which is ${VEXA_LEGAL_EFFECTIVE}.`,
  },
];

export const VEXA_TERMS: Clause[] = [
  {
    t: 'Who we are',
    d: 'Vexa is owned and operated by Berreto (Private) Limited, a company registered with the Securities and Exchange Commission of Pakistan, which also makes the Velocity Rides app. “We”, “us” and “our” mean that company. Our company website is berreto.com; our support address, phone and email are on velocityrides.app/vexa/support.',
  },
  {
    t: 'What Vexa is',
    d: 'Vexa is software that does a social media team’s work for your business: it reads your market, plans and makes content, posts it to the accounts you connect, answers comments, runs the ads you approve inside the daily limit you set, and writes to leads. It is a tool you direct, not an agency, and it promises no particular reach, following, sales or ad result.',
  },
  {
    t: 'Using it',
    d: 'You need a business and you must be 18 or over. What you tell Vexa about your business must be true, and what goes out on your accounts is published in your name — so you are responsible for it, whether you approved each piece or let it post for you. You choose which of those two it is, and you can change it at any time.',
  },
  {
    t: 'The accounts you connect',
    d: 'Connecting Facebook, Instagram, TikTok, YouTube, Google or a mailbox is you authorising us to act on that account within the permissions you grant, and within that platform’s own terms, which you keep. We use the access for nothing but running your workspace. You can disconnect any of them at any time, and a platform can withdraw access at any time, which may stop part of the service until it is reconnected.',
  },
  {
    t: 'YouTube',
    d: 'Vexa publishes to your own YouTube channel and answers the comments left on those videos using YouTube API Services, and only ever on your express approval of each video and each reply — autopilot does not apply to YouTube, and you keep final control of what is on your channel. By using Vexa you agree to be bound by the YouTube Terms of Service, and Google’s own handling of your information is governed by the Google Privacy Policy at policies.google.com/privacy. You can withdraw our access at any time at myaccount.google.com/permissions.',
    link: { href: 'https://www.youtube.com/t/terms', label: 'YouTube Terms of Service' },
  },
  {
    t: 'Google Ads',
    d: 'If you connect Google Ads, Vexa reads that account to show you what your campaigns spent and brought in, and — on the campaigns Vexa itself creates, at your instruction and inside the daily limit you set — creates and pauses campaigns, ad groups and ads in it. We read nothing but the ad account you pick, we never change your billing, and the money is charged by Google to you, never to us. Google’s own handling of your information is governed by the Google Privacy Policy at policies.google.com/privacy, and you can withdraw our access at any time at myaccount.google.com/permissions.',
  },
  {
    t: 'Plans and prices',
    d: `Vexa is sold by the month or by the year, in US dollars: ${PLAN_LIST} a month. Paid by the year it is $${STUDIO_YEAR_SAVING_USD} a month less, charged once for the twelve months. Any plan can start with ${STUDIO_TRIAL_HOURS} hours for ${studioUsd(STUDIO_TRIAL_USD)}, so you can see it work first. ${FIVE_HOURS} Prices on the site may change; the price you paid is the price for the period you paid for.`,
  },
  {
    t: 'Paying',
    d: 'By debit or credit card, taken by Stripe on Stripe’s own page, or by bank transfer — you send the payment, upload the proof, and the workspace opens once it is checked. A payment for a plan buys exactly one month or one year, and credits are bought once: nothing renews on its own, no card is kept on file, and your statement shows the amount in US dollars, at the exchange rate your own bank chooses.',
  },
  {
    t: 'Stopping, and refunds',
    d: 'Stopping is simply not paying again. If you ask for your money back before the team has started work, we refund the payment in full, to the same card or account it came from, within 7 working days of agreeing it. Once the team has started work for that month or year, that period is not refunded, but nothing further is charged and your access runs to the end of what you paid for. If something looks wrong on your statement, write to us first — we can usually settle it the same day, which is faster than a bank dispute.',
  },
  {
    t: 'What you spend on ads',
    d: 'Advertising money goes from you to Meta or Google, never through us. You set a daily limit and the code holds the ads inside it, but the ad accounts, their billing and anything those platforms charge are yours. We are not responsible for a platform rejecting, pausing or charging for an ad.',
  },
  {
    t: 'What you may not do with it',
    d: 'No spam, no scams, no impersonating someone else, nothing illegal where you sell, nothing adult, hateful or misleading, and nothing that breaks the rules of the platform it would be posted to. We may pause or end a workspace that does any of it, and we will tell you why.',
  },
  {
    t: 'What is made for you',
    d: 'The posts, reels, captions and campaigns made for your business are yours to use. Footage and music the service adds are public domain or licensed for this use; anything you upload yourself must be yours to use. We keep the rights to Vexa itself — the software, the site and the way it works.',
  },
  {
    t: 'Where the words come from',
    d: 'The writing, the research and the pictures are produced with Google Gemini and tools like it, and software of that kind can be wrong or out of date. Read what is going out, especially a price, an offer or a claim about your business. Nothing is published to an account you did not connect.',
  },
  {
    t: 'When it is not working',
    d: 'We run Vexa with reasonable skill and care, but we do not promise it will be uninterrupted or error-free, and the platforms it depends on can change their rules or their software without notice. We may add, change or withdraw parts of the service; if a change takes away something you paid for, tell us and we will put it right under the refund terms above.',
  },
  {
    t: 'Our responsibility, and its limits',
    d: 'Nothing here excludes liability for fraud, for death or personal injury caused by our negligence, or for anything else that cannot be excluded under Pakistani law. Subject to that, our total liability to you for any claim connected with Vexa is limited to what you paid us for it in the twelve months before the claim, and we are not liable for indirect or consequential loss, lost profit, lost followers or lost opportunity.',
  },
  {
    t: 'Ending it',
    d: 'You can stop at any time, and ask for your workspace to be deleted — the Delete your workspace page says how. We may end an account that breaks these terms, that charges back a payment whose benefit it keeps, or that we are required by law to close.',
  },
  {
    t: 'Changes to these terms',
    d: `We may change these terms; the date above, ${VEXA_LEGAL_EFFECTIVE}, is when they last changed. Paying for a new period means accepting the terms as they stand then.`,
  },
  {
    t: 'Governing law',
    d: 'These terms are governed by the laws of the Islamic Republic of Pakistan, and the courts of Pakistan have jurisdiction over any dispute. If any part of them is found unenforceable, the rest continues to apply.',
  },
];

export const VEXA_DELETION: Clause[] = [
  {
    t: 'Delete in the Vexa app',
    d: 'Open Profile, choose Delete my account, enter your password and confirm permanent deletion. This removes your private chats, connected credentials, uploaded files and workspace. A separate Velocity Rides account can continue to use its own sign-in.',
  },
  {
    t: 'Request deletion without the app',
    link: { href: 'mailto:business@velocityrides.app?subject=Delete%20my%20Vexa%20workspace', label: 'Request Vexa account deletion by email' },
    d: 'Email business@velocityrides.app from the address you signed up with, with “Delete my Vexa workspace” as the subject. That address is how we know it is you; if you cannot write from it, tell us the business name and the last payment you made and we will verify it another way.',
  },
  {
    t: 'What is deleted',
    d: 'Your saved Vexa chat sessions and everything in the workspace: your business brief and market analysis, every planned, made and posted piece and how it did, the comments and replies drafted for you, the leads the sales agent found and the emails it wrote, your connected accounts’ names and pictures, any stored mailbox password, the requests Vexa refused, the reports you sent, and your log-in. It is deleted within 30 days of the request, and anything that came from the YouTube API within 7 calendar days.',
  },
  {
    t: 'What stays, and why',
    d: 'Records of payments — what was paid, when and for what — are kept for as long as tax and company law require. Anything already published to your own Facebook, Instagram, TikTok or YouTube account stays there: it is on your account, not ours, and only you can take it down.',
  },
  {
    t: 'Stopping without deleting',
    d: 'If you only want it to stop, do not pay for the next period: nothing renews on its own, the team pauses at the end of what you paid for, and nothing is posted after that. Your workspace stays as it is until you ask for it to be deleted.',
  },
];

export const VEXA_SUPPORT: Clause[] = [
  {
    t: 'Who you are dealing with',
    d: `Vexa is owned and operated by Berreto (Private) Limited, a company registered with the Securities and Exchange Commission of Pakistan. “Vexa” is the name it trades under and the name on your receipt. Its company website is berreto.com.`,
  },
  {
    t: 'How to reach a person',
    d: `Email ${SUPPORT_EMAIL} about anything at all — the service, a connected account, an invoice or a refund. Phone or WhatsApp ${SUPPORT_PHONE}, the same number for both. By post: ${SUPPORT_ADDRESS}. Email and WhatsApp are read every day. Tell us the address you signed up with and, for anything about money, the payment or receipt — that is enough to find it.`,
  },
  {
    t: 'What you are buying',
    d: `Vexa is software that does a social media team’s work for your business: it reads your market, plans and makes the content, posts it to the accounts you connect, answers comments, runs the ads you approve inside the daily limit you set, and writes to leads. It is a tool you direct, not an agency, and it promises no particular reach, following or sales.`,
  },
  {
    t: 'What it costs',
    d: `Sold by the month or by the year, in US dollars: ${PLAN_LIST} a month. Paid by the year it is $${STUDIO_YEAR_SAVING_USD} a month less, charged once for the twelve months. Any plan can start with ${STUDIO_TRIAL_HOURS} hours for ${studioUsd(STUDIO_TRIAL_USD)}, so you can see it work before you pay for a month. Each payment buys exactly that one period — nothing renews on its own and no card is kept on file to be charged again. ${FIVE_HOURS}`,
  },
  {
    t: 'How you pay',
    d: `By debit or credit card, taken by Stripe on Stripe’s own page — we never see, handle or store your card number — or by bank transfer, where you send the payment, upload the proof, and the workspace opens once it is checked. Your statement shows the amount in US dollars; your own bank decides the exchange rate it uses. Money you spend on advertising goes from you to Meta or Google, never through us.`,
  },
  {
    t: 'Refunds',
    d: `If you ask for your money back before the team has started work, we refund the payment in full, to the same card or account it came from, within 7 working days of agreeing it. Once the team has started work for that month or year, that period is not refunded, but nothing further is charged and your access runs to the end of what you paid for. Stopping is simply not paying again.`,
  },
  {
    t: 'If something looks wrong on your statement',
    d: `Write to ${SUPPORT_EMAIL} first. We can usually settle it the same day, which is faster than a bank dispute.`,
  },
  {
    t: 'Your accounts and your data',
    d: `You can disconnect any connected account from Connected accounts in your workspace, which deletes the stored token at once. What we hold and why is in the privacy policy, and a workspace and everything in it can be deleted — the Delete your workspace page says how.`,
  },
  {
    t: 'If we cannot agree',
    d: `Write to ${SUPPORT_EMAIL} with what happened and what you want done. A person reads it. Complaints are handled under the Terms of Service, which also says whose law applies.`,
  },
];
