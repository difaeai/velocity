import { HttpsError } from 'firebase-functions/v2/https';
import { db } from '../lib/firebase';
import { whatsAppOtpConfig, sendOtpTemplate } from '../whatsapp/client';
import { pktDayKey } from '../whatsapp/policy';
import { countOtpUsage, passOtpGates, readOtpSettings, suppressWhatsAppOtp } from './whatsappOtp';

type SmsProvider = (phone: string, code: string) => Promise<boolean>;

const sendPk: SmsProvider = async (phone, code) => {
  const { SENDPK_API_KEY, SENDPK_SENDER, SENDPK_OTP_TEMPLATE_ID } = process.env;
  if (!SENDPK_API_KEY || !SENDPK_SENDER || !SENDPK_OTP_TEMPLATE_ID) return false;
  const response = await fetch('https://sendpk.com/api/sms.php', {
    method: 'POST',
    body: new URLSearchParams({
      api_key: SENDPK_API_KEY,
      sender: SENDPK_SENDER,
      mobile: phone,
      template_id: SENDPK_OTP_TEMPLATE_ID,
      message: JSON.stringify({ otp: code }),
    }),
    signal: AbortSignal.timeout(12_000),
  });
  return response.ok && /^OK ID:\s*\d+/i.test((await response.text()).trim());
};

export async function deliverPinOtp(phone: string, code: string, preferSms: boolean) {
  const to = phone.slice(1);
  // Preserve Firebase's configured store-review numbers and fixed test codes.
  const settings = readOtpSettings((await db.doc('config/whatsappOtp').get()).data());
  if (settings.demoNumbers.includes(to)) return { channel: 'native_sms' as const };
  const cfg = whatsAppOtpConfig();
  if (!preferSms && cfg) {
    const day = pktDayKey(Date.now());
    const gate = await passOtpGates(to, day);
    if (gate === 'rate-limited')
      throw new HttpsError('resource-exhausted', 'Too many requests. Try again later.');
    if (gate === 'pass') {
      const sent = await sendOtpTemplate(cfg, to, code);
      countOtpUsage(sent.ok ? 'otpSent' : 'otpFailed', day);
      if (sent.ok) return { channel: 'whatsapp' as const, messageId: sent.messageId ?? null };
      if (sent.action === 'halt') await suppressWhatsAppOtp(sent.detail, sent.code);
    }
  }
  if (await sendPk(to, code).catch(() => false)) return { channel: 'sms' as const };
  return { channel: 'native_sms' as const };
}
