import type { Metadata } from 'next';

/** Whoever signs in here is a customer of Vexa's: neither the browser tab nor a shared link says "Velocity Rides Admin". */
export const metadata: Metadata = {
  title: { absolute: 'Vexa' },
  description: 'Vexa, your social media virtual assistant.',
};

export default function StudioLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return children;
}
