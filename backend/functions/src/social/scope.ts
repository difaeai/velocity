/**
 * Which workspace the code running right now belongs to.
 *
 * The AsyncLocalStorage behind `workspace.ts`, on its own so that leaf modules
 * (the AI meter, the key store) can ask without importing the desk — which
 * imports the engine, which imports them.
 */
import { AsyncLocalStorage } from 'node:async_hooks';

import type { Brand } from '../studio/plans';

export const HOUSE = 'velocity';

/** The five hours a person's request is let into (`ai/fiveHours.ts`), in USD of AI. */
export interface Asked {
  /** What they hold in all, and what of it is left: less with every call this request makes. */
  holdsUsd: number;
  leftUsd: number;
  endsAtMs: number;
  /** Set when a credit was opened to let it in: how many are left. */
  creditsLeft?: number;
}

export interface Scope {
  wid: string;
  brand: Brand | null;
  /** Somebody asked for this, and it is counted on their five hours. Absent on everything that runs by itself. */
  asked?: Asked;
}

export const scope = new AsyncLocalStorage<Scope>();

export const currentWorkspace = (): string => scope.getStore()?.wid ?? HOUSE;
export const isHouse = (): boolean => currentWorkspace() === HOUSE;
export const askedNow = (): Asked | undefined => scope.getStore()?.asked;
/** The customer's brand; null in the house, whose brand is written into the prompts. */
export const workspaceBrand = (): Brand | null => scope.getStore()?.brand ?? null;
