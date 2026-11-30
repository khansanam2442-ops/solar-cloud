import nodemailer from 'nodemailer';
import { controlDb } from '../db/controlPool';
import { decryptCredential, encryptCredential } from '../utils/crypto';

export interface SaasSmtpConfig {
  smtpHost: string;
  smtpPort: number;
  smtpSecurity: 'TLS' | 'SSL';
  smtpUser: string;
  senderName: string;
  senderEmail: string;
  enabled: boolean;
  hasPassword: boolean;
  lastTestedAt?: string | null;
  lastTestStatus?: string | null;
  lastTestMessage?: string | null;
}

export async function getSmtpConfig(includeDecryptedPassword = false): Promise<{
  config: SaasSmtpConfig;
  password?: string;
}> {
  const rows = await controlDb.query<any>(
    "SELECT * FROM `saas_system_settings` WHERE `setting_key` = 'smtp_config' LIMIT 1"
  );
  if (rows.length === 0) {
    return {
      config: {
        smtpHost: 'smtp.gmail.com',
        smtpPort: 587,
        smtpSecurity: 'TLS',
        smtpUser: '',
        senderName: 'SolarPulse SaaS Billing',
        senderEmail: '',
        enabled: false,
        hasPassword: false
      }
    };
  }
  const row = rows[0];
  let parsed: any = {};
  try {
    parsed = JSON.parse(row.setting_value_json || '{}');
  } catch {}
  const hasPassword = Boolean(row.encrypted_secret && row.iv && row.auth_tag);
  let password = '';
  if (includeDecryptedPassword && hasPassword) {
    password = decryptCredential(row.encrypted_secret, row.iv, row.auth_tag);
  }
  return {
    config: {
      smtpHost: parsed.smtpHost || 'smtp.gmail.com',
      smtpPort: Number(parsed.smtpPort) || 587,
      smtpSecurity: parsed.smtpSecurity === 'SSL' ? 'SSL' : 'TLS',
      smtpUser: parsed.smtpUser || '',
      senderName: parsed.senderName || 'SolarPulse SaaS Billing',
      senderEmail: parsed.senderEmail || parsed.smtpUser || '',
      enabled: Boolean(parsed.enabled),
      hasPassword,
      lastTestedAt: parsed.lastTestedAt || null,
      lastTestStatus: parsed.lastTestStatus || null,
      lastTestMessage: parsed.lastTestMessage || null
    },
    ...(includeDecryptedPassword ? { password } : {})
  };
}

export async function saveSmtpConfig(input: {
  smtpHost: string;
  smtpPort: number;
  smtpSecurity: 'TLS' | 'SSL';
  smtpUser: string;
  smtpPassword?: string;
  senderName: string;
  senderEmail: string;
  enabled: boolean;
  updatedBy: string;
}): Promise<SaasSmtpConfig> {
  const existing = await controlDb.query<any>(
    "SELECT `encrypted_secret`, `iv`, `auth_tag`, `setting_value_json` FROM `saas_system_settings` WHERE `setting_key` = 'smtp_config' LIMIT 1"
  );
  let encryptedSecret = existing[0]?.encrypted_secret || null;
  let iv = existing[0]?.iv || null;
  let authTag = existing[0]?.auth_tag || null;
  let prevJson: any = {};
  try {
    prevJson = JSON.parse(existing[0]?.setting_value_json || '{}');
  } catch {}

  if (input.smtpPassword && input.smtpPassword.trim()) {
    const enc = encryptCredential(input.smtpPassword.trim());
    encryptedSecret = enc.ciphertext;
    iv = enc.iv;
    authTag = enc.authTag;
  }

  const valueJson = JSON.stringify({
    smtpHost: input.smtpHost.trim(),
    smtpPort: Number(input.smtpPort) || 587,
    smtpSecurity: input.smtpSecurity === 'SSL' ? 'SSL' : 'TLS',
    smtpUser: input.smtpUser.trim(),
    senderName: input.senderName.trim() || 'SolarPulse SaaS',
    senderEmail: (input.senderEmail || input.smtpUser).trim(),
    enabled: Boolean(input.enabled),
    lastTestedAt: prevJson.lastTestedAt || null,
    lastTestStatus: prevJson.lastTestStatus || null,
    lastTestMessage: prevJson.lastTestMessage || null
  });

  await controlDb.query(
    `INSERT INTO \`saas_system_settings\` (\`setting_key\`, \`setting_value_json\`, \`encrypted_secret\`, \`iv\`, \`auth_tag\`, \`updated_by\`)
     VALUES ('smtp_config', ?, ?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE
       \`setting_value_json\` = VALUES(\`setting_value_json\`),
       \`encrypted_secret\` = VALUES(\`encrypted_secret\`),
       \`iv\` = VALUES(\`iv\`),
       \`auth_tag\` = VALUES(\`auth_tag\`),
       \`updated_by\` = VALUES(\`updated_by\`)`,
    [valueJson, encryptedSecret, iv, authTag, input.updatedBy]
  );

  return (await getSmtpConfig(false)).config;
}

export async function sendSaasEmail(params: {
  to: string;
  subject: string;
  html: string;
  text?: string;
}): Promise<{ sent: boolean; messageId?: string; reason?: string }> {
  const { config, password } = await getSmtpConfig(true);
  if (!config.enabled || !config.smtpUser || !password) {
    return { sent: false, reason: 'Platform SMTP is disabled or credentials are not configured.' };
  }

  const transporter = nodemailer.createTransport({
    host: config.smtpHost,
    port: config.smtpPort,
    secure: config.smtpSecurity === 'SSL',
    auth: {
      user: config.smtpUser,
      pass: password
    }
  });

  const info = await transporter.sendMail({
    from: `"${config.senderName}" <${config.senderEmail || config.smtpUser}>`,
    to: params.to,
    subject: params.subject,
    text: params.text,
    html: params.html
  });

  return { sent: true, messageId: info.messageId };
}

export async function testSaasSmtp(recipient: string, adminEmail: string): Promise<{ success: boolean; message: string }> {
  const { config, password } = await getSmtpConfig(true);
  if (!config.smtpUser || !password) {
    return { success: false, message: 'SMTP username and password are required before testing.' };
  }

  try {
    const transporter = nodemailer.createTransport({
      host: config.smtpHost,
      port: config.smtpPort,
      secure: config.smtpSecurity === 'SSL',
      auth: { user: config.smtpUser, pass: password }
    });
    await transporter.verify();
    const info = await transporter.sendMail({
      from: `"${config.senderName}" <${config.senderEmail || config.smtpUser}>`,
      to: recipient,
      subject: 'SolarPulse SaaS SMTP Verification',
      html: `<p>SMTP verification succeeded for <strong>${config.senderName}</strong> initiated by ${adminEmail}.</p>`
    });

    const rows = await controlDb.query<any>(
      "SELECT `setting_value_json` FROM `saas_system_settings` WHERE `setting_key` = 'smtp_config' LIMIT 1"
    );
    const json = rows[0] ? JSON.parse(rows[0].setting_value_json || '{}') : config;
    json.lastTestedAt = new Date().toISOString();
    json.lastTestStatus = 'SUCCESS';
    json.lastTestMessage = `Delivered Message-ID ${info.messageId}`;
    await controlDb.query(
      "UPDATE `saas_system_settings` SET `setting_value_json` = ? WHERE `setting_key` = 'smtp_config'",
      [JSON.stringify(json)]
    );

    return { success: true, message: `Test email sent to ${recipient} (ID: ${info.messageId}).` };
  } catch (err: any) {
    const msg = err?.message || 'SMTP verification failed';
    const rows = await controlDb.query<any>(
      "SELECT `setting_value_json` FROM `saas_system_settings` WHERE `setting_key` = 'smtp_config' LIMIT 1"
    );
    if (rows[0]) {
      const json = JSON.parse(rows[0].setting_value_json || '{}');
      json.lastTestedAt = new Date().toISOString();
      json.lastTestStatus = 'FAILED';
      json.lastTestMessage = msg;
      await controlDb.query(
        "UPDATE `saas_system_settings` SET `setting_value_json` = ? WHERE `setting_key` = 'smtp_config'",
        [JSON.stringify(json)]
      ).catch(() => {});
    }
    return { success: false, message: msg };
  }
}
