import crypto from 'crypto';
import { controlDb } from '../db/controlPool';
import { getSaasConfig } from '../config';
import { decryptCredential, encryptCredential, timingSafeEqualStr } from '../utils/crypto';

export interface RazorpayConfigView {
  configured: boolean;
  enabled: boolean;
  mode: 'TEST' | 'LIVE';
  keyId: string;
  hasKeySecret: boolean;
  hasWebhookSecret: boolean;
}

export async function getRazorpayConfig(includeSecrets = false): Promise<{
  view: RazorpayConfigView;
  keySecret?: string;
  webhookSecret?: string;
}> {
  const envCfg = getSaasConfig().razorpayEnv;
  const rows = await controlDb.query<any>(
    "SELECT * FROM `saas_system_settings` WHERE `setting_key` = 'razorpay_config' LIMIT 1"
  );

  let parsed: any = {};
  let storedSecrets: { keySecret?: string; webhookSecret?: string } = {};

  if (rows[0]) {
    try {
      parsed = JSON.parse(rows[0].setting_value_json || '{}');
    } catch {}
    if (rows[0].encrypted_secret && rows[0].iv && rows[0].auth_tag) {
      try {
        storedSecrets = JSON.parse(decryptCredential(rows[0].encrypted_secret, rows[0].iv, rows[0].auth_tag));
      } catch {}
    }
  }

  const keyId = parsed.keyId || envCfg.keyId || '';
  const keySecret = storedSecrets.keySecret || envCfg.keySecret || '';
  const webhookSecret = storedSecrets.webhookSecret || envCfg.webhookSecret || '';
  const mode = (parsed.mode === 'LIVE' || keyId.startsWith('rzp_live_')) ? 'LIVE' : 'TEST';

  return {
    view: {
      configured: Boolean(keyId && keySecret),
      enabled: parsed.enabled !== undefined ? Boolean(parsed.enabled) : Boolean(keyId && keySecret),
      mode,
      keyId,
      hasKeySecret: Boolean(keySecret),
      hasWebhookSecret: Boolean(webhookSecret)
    },
    ...(includeSecrets ? { keySecret, webhookSecret } : {})
  };
}

export async function saveRazorpayConfig(input: {
  keyId: string;
  keySecret?: string;
  webhookSecret?: string;
  enabled: boolean;
  mode: 'TEST' | 'LIVE';
  updatedBy: string;
}): Promise<RazorpayConfigView> {
  const existing = await getRazorpayConfig(true);
  const nextSecret = input.keySecret?.trim() || existing.keySecret || '';
  const nextWebhook = input.webhookSecret?.trim() || existing.webhookSecret || '';

  const enc = encryptCredential(JSON.stringify({ keySecret: nextSecret, webhookSecret: nextWebhook }));
  const valJson = JSON.stringify({
    keyId: input.keyId.trim(),
    enabled: Boolean(input.enabled),
    mode: input.mode === 'LIVE' ? 'LIVE' : 'TEST'
  });

  await controlDb.query(
    `INSERT INTO \`saas_system_settings\` (\`setting_key\`, \`setting_value_json\`, \`encrypted_secret\`, \`iv\`, \`auth_tag\`, \`updated_by\`)
     VALUES ('razorpay_config', ?, ?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE
       \`setting_value_json\` = VALUES(\`setting_value_json\`),
       \`encrypted_secret\` = VALUES(\`encrypted_secret\`),
       \`iv\` = VALUES(\`iv\`),
       \`auth_tag\` = VALUES(\`auth_tag\`),
       \`updated_by\` = VALUES(\`updated_by\`)`,
    [valJson, enc.ciphertext, enc.iv, enc.authTag, input.updatedBy]
  );

  return (await getRazorpayConfig(false)).view;
}

export async function createRazorpayOrder(params: {
  amountInr: number;
  receipt: string;
  notes?: Record<string, string>;
}): Promise<{ orderId: string; amountPaise: number; currency: string; keyId: string }> {
  const { view, keySecret } = await getRazorpayConfig(true);
  if (!view.enabled || !view.keyId || !keySecret) {
    throw new Error('Razorpay payment gateway is not configured or is disabled in System Settings.');
  }

  const amountPaise = Math.round(params.amountInr * 100);
  if (amountPaise < 100) {
    throw new Error('Minimum Razorpay transaction amount is ₹1.00.');
  }

  const authHeader = 'Basic ' + Buffer.from(`${view.keyId}:${keySecret}`).toString('base64');
  const response = await fetch('https://api.razorpay.com/v1/orders', {
    method: 'POST',
    headers: {
      Authorization: authHeader,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      amount: amountPaise,
      currency: 'INR',
      receipt: params.receipt.slice(0, 40),
      notes: params.notes || {}
    })
  });

  const data: any = await response.json().catch(() => ({}));
  if (!response.ok || !data?.id) {
    throw new Error(data?.error?.description || data?.error?.reason || `Razorpay API error (${response.status})`);
  }

  return {
    orderId: data.id,
    amountPaise: data.amount,
    currency: data.currency || 'INR',
    keyId: view.keyId
  };
}

export async function verifyRazorpayPaymentSignature(params: {
  orderId: string;
  paymentId: string;
  signature: string;
}): Promise<boolean> {
  const { keySecret } = await getRazorpayConfig(true);
  if (!keySecret) return false;
  const generated = crypto
    .createHmac('sha256', keySecret)
    .update(`${params.orderId}|${params.paymentId}`)
    .digest('hex');
  return timingSafeEqualStr(generated, params.signature);
}

export async function verifyRazorpayWebhookSignature(rawBody: string, signature: string): Promise<boolean> {
  const { webhookSecret } = await getRazorpayConfig(true);
  if (!webhookSecret || !signature) return false;
  const generated = crypto.createHmac('sha256', webhookSecret).update(rawBody).digest('hex');
  return timingSafeEqualStr(generated, signature);
}
