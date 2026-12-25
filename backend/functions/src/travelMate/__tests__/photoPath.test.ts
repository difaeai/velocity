/** The ride photo a Travel Partner profile copies is the caller's own, and nobody else's file. */
import { describe, expect, it } from 'vitest';

import { isOwnPhotoPath } from '../upsertProfile';

const ME = 'rider-1';
const SOMEONE_ELSE = 'rider-2';

describe('the photo a profile may copy', () => {
  it('is the one the upload wrote', () => {
    expect(isOwnPhotoPath(`avatars/${ME}.jpg`, ME)).toBe(true);
    expect(isOwnPhotoPath(`travelMatePhotos/${ME}.jpg`, ME)).toBe(true);
    expect(isOwnPhotoPath(`users/${ME}/avatar/face.jpg`, ME)).toBe(true);
  });

  it('is never another person’s document', () => {
    for (const path of [
      `settlements/${SOMEONE_ELSE}/receipt.jpg`,
      `cnic/${SOMEONE_ELSE}/front.jpg`,
      `drivers/${SOMEONE_ELSE}/documents/licence.pdf`,
      `partners/${SOMEONE_ELSE}/proof.jpg`,
      `businessAdPayments/${SOMEONE_ELSE}/slip.jpg`,
      `dashcam/${SOMEONE_ELSE}/trip-9/1764000000000.mp4`,
      `avatars/${SOMEONE_ELSE}.jpg`,
      `users/${SOMEONE_ELSE}/avatar/face.jpg`,
    ]) {
      expect(isOwnPhotoPath(path, ME)).toBe(false);
    }
  });

  it('is not fooled by a uid that only starts the same way', () => {
    // `rider-10` must not pass as `rider-1`: the dot and the slash are what
    // end the id in the two shapes `uploadUserPhoto` writes.
    expect(isOwnPhotoPath(`avatars/${ME}0.jpg`, ME)).toBe(false);
    expect(isOwnPhotoPath(`users/${ME}0/avatar/face.jpg`, ME)).toBe(false);
  });
});
