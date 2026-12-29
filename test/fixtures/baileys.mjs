// Synthetic codec for persistence tests only. No network or WhatsApp client.
export const BufferJSON = {
  replacer: (_, value) => value,
  reviver: (_, value) => value?.type === 'Buffer' ? Buffer.from(value.data) : value,
};
export const initAuthCreds = () => ({ registered: false });
export const proto = { Message: { AppStateSyncKeyData: { fromObject: value => value } } };
export const Browsers = {};
export const DisconnectReason = {};
export function makeWASocket() { throw new Error('QA only'); }
