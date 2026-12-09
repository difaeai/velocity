import { describe, expect, it } from 'vitest';
import { driverEntryRoute } from '../driverEntryRoute';

describe('driver destination after PIN verification', () => {
  it('opens registration for a new driver or a returned application', () => {
    expect(driverEntryRoute()).toBe('/passenger/become-driver/start');
    expect(driverEntryRoute({ verificationStatus: 'rejected' })).toBe('/passenger/become-driver/checklist');
  });

  it('resumes the face scan even when the application is marked pending', () => {
    expect(driverEntryRoute({ verificationStatus: 'pending', verification: { status: 'awaiting_face_scan' } }))
      .toBe('/passenger/become-driver/checklist');
  });

  it('opens the status screen while pending and the dashboard after approval', () => {
    expect(driverEntryRoute({ verificationStatus: 'pending' })).toBe('/passenger/become-driver/submitted');
    expect(driverEntryRoute({ verificationStatus: 'approved' })).toBe('/driver/home');
  });
});
