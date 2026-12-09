/** Destination after a driver has authenticated and completed the rider profile. */
export function driverEntryRoute(profile?: { verificationStatus?: string; verification?: { status?: string } }) {
  if (profile?.verificationStatus === 'approved') return '/driver/home';
  if (!profile) return '/passenger/become-driver/start';
  if (profile.verificationStatus === 'rejected' || profile.verification?.status === 'awaiting_face_scan') {
    return '/passenger/become-driver/checklist';
  }
  return '/passenger/become-driver/submitted';
}
