import nodemailer from 'nodemailer';

export function createMailer({
  env = process.env,
  transportFactory = nodemailer.createTransport,
  logger = console,
  verify = true
} = {}) {
  const transporter = transportFactory({
    host: env.SMTP_HOST,
    port: Number(env.SMTP_PORT || 587),
    secure: Number(env.SMTP_PORT) === 465,
    auth: {
      user: env.SMTP_USER,
      pass: env.SMTP_PASS
    },
  });

  if (verify) {
    transporter.verify((err) => {
      if (err) logger.error('[MAIL:verify:error]', err.message);
      else logger.log('[MAIL:verify] SMTP ready');
    });
  }

  const sendMailChecked = async (to, subject, text) => {
    const info = await transporter.sendMail({
      from: env.SMTP_FROM || env.SMTP_USER,
      to,
      subject,
      text
    });

    logger.log('[MAIL:sent]', info.messageId);
    return info;
  };

  const sendMail = async (to, subject, text) => {
    try {
      await sendMailChecked(to, subject, text);
    } catch (err) {
      logger.error('[MAIL:error]', err.message);
    }
  };

  return Object.freeze({
    sendMail,
    sendMailChecked
  });
}
