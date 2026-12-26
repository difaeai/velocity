import React from 'react';
import ActivityScreen from './ActivityScreen';
import AdsDesk from './AdsDesk';
import ContentDesk from './ContentDesk';
import ProductHunt from './ProductHunt';
import ResearchDesk from './ResearchDesk';
import SalesDesk from './SalesDesk';
import TeachVexa from './TeachVexa';
import CampaignIdeas from './CampaignIdeas';
import MyMedia from './MyMedia';
import Billing from './Billing';
import Booster from './Booster';
import ConnectedAccounts from './ConnectedAccounts';
import Guide from './Guide';
import Scheduler from './Scheduler';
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
      return <ResearchDesk />;
    case 'Content Team':
    case 'Content':
      return <ContentDesk />;
    case 'Campaign ideas':
      return <CampaignIdeas />;
    case 'Content Scheduler':
      return <Scheduler onOpen={ctx.onOpen} />;
    case 'My media':
      return <MyMedia />;
    case 'Ads Expert':
      return <AdsDesk onOpen={ctx.onOpen} />;
    case 'Sales Team':
    case 'Outreach':
      return <SalesDesk />;
    case 'Vexa Booster':
      return <Booster />;
    case 'Product Hunt':
      return <ProductHunt />;
    case 'Connected Accounts':
      return <ConnectedAccounts />;
    case 'How to use Vexa':
      return <Guide onOpen={ctx.onOpen} />;
    case 'Make me Learn':
      return <TeachVexa />;
    case 'Usage':
      return <UsageScreen onOpen={ctx.onOpen} />;
    case 'Billing':
      return <Billing onOpen={ctx.onOpen} />;
    case 'Vexa Pro':
    case 'Upgrade to Pro':
    case 'Subscription':
      return <ProPlans />;
    case 'Activity':
      return <ActivityScreen onOpen={ctx.onOpen} />;
    case 'Profile':
    case 'Your business':
      return <ProfileScreen onOpen={ctx.onOpen} onLogout={ctx.onLogout} />;
    case 'Notifications':
      return <ActivityScreen attention onOpen={ctx.onOpen} />;
    case 'Ask Vexa':
      return <AskVexa goal={ctx.goal} />;
    default:
      return <Pane title={title} line="This screen is next — the drawer already takes you here." />;
  }
}
