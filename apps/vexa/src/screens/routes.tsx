import React from 'react';
import LiveDesk from './LiveDesk';
import ActivityScreen from './ActivityScreen';
import CampaignIdeas from './CampaignIdeas';
import MyMedia from './MyMedia';
import Billing from './Billing';
import Booster from './Booster';
import ConnectedAccounts from './ConnectedAccounts';
import AskVexa from './AskVexa';
import Meeting from './Meeting';
import Viral from './Viral';
import UsageBilling from './UsageBilling';
import Pane from './Pane';
import ProfileScreen from './ProfileScreen';
import ProPlans from './ProPlans';
import UsageScreen from './Usage';

export type Ctx = {
  /** Push another destination from inside a screen. */
  onOpen: (title: string) => void;
  onLogout: () => void;
  /** Hand her a new sentence and open Ask Vexa on it. */
  onAsk: (text: string) => void;
  onMeet: (text: string) => void;
  /** What the home box was asked for, when the destination is Ask Vexa. */
  goal?: string;
};

/**
 * One place that says which screen a title means. Everything the drawer, the
 * tabs, the home tiles and the bell point at is listed here; anything else
 * falls back to the stand-in pane.
 */
export function screenFor(title: string, ctx: Ctx): React.ReactNode {
  switch (title) {
    case 'Start Meeting with Vexa': return <Meeting kickoff={ctx.goal} />;
    case 'Go Viral with Vexa': return <Viral onMeet={ctx.onMeet} />;
    case 'Usage & Billing': return <UsageBilling onOpen={ctx.onOpen} />;
    case 'Research Team':
      return <LiveDesk path="research" description="Review market research and briefs for your business." />;
    case 'Content Team':
    case 'Content':
      return <LiveDesk path="calendar" description="Manage real drafts, approvals and scheduled posts in your content calendar." />;
    case 'Campaign ideas':
      return <CampaignIdeas />;
    case 'My media':
      return <MyMedia />;
    case 'Ads Expert':
      return <LiveDesk path="ads" description="Plan campaigns, set your budget and review ad performance." />;
    case 'Sales Team':
      return <LiveDesk path="sales" description="Review leads and work with your sales team." />;
    case 'Vexa Booster':
      return <Booster />;
    case 'Product Hunt':
      return (
        <LiveDesk
          path="product-hunt"
          description="Find products worth selling where you are, with real ratings, real prices and the local vendors to buy from."
        />
      );
    case 'Connected Accounts':
      return <ConnectedAccounts />;
    case 'Make me Learn':
      return <LiveDesk path="automation" description="Save the instructions your team uses when creating work." />;
    case 'Usage':
      return <UsageScreen onOpen={ctx.onOpen} />;
    case 'Billing':
      return <Billing onOpen={ctx.onOpen} />;
    case 'Vexa Pro':
    case 'Upgrade to Pro':
    case 'Subscription':
      return <ProPlans />;
    case 'Activity':
      return <ActivityScreen />;
    case 'Profile':
    case 'Your business':
      return <ProfileScreen onOpen={ctx.onOpen} onLogout={ctx.onLogout} />;
    case 'Notifications':
      return <ActivityScreen attention />;
    case 'Ask Vexa':
      return <AskVexa goal={ctx.goal} />;
    case 'Outreach':
      return <LiveDesk path="sales" description="Review prospects and approve outreach in your sales workspace." />;
    default:
      return <Pane title={title} line="This screen is next — the drawer already takes you here." />;
  }
}
