import nodemailer from 'nodemailer';
import type { EmailSender } from './registration.js';

export interface SmtpSettings {
  host: string;
  port: number;
  secure: boolean;
  user: string;
  password: string;
  from: string;
}

export function smtpEmailSender(settings: SmtpSettings): EmailSender {
  const transport = nodemailer.createTransport({
    host: settings.host, port: settings.port, secure: settings.secure,
    requireTLS: !settings.secure,
    auth: { user: settings.user, pass: settings.password },
  });
  return {
    async sendOtp(email, code) {
      await transport.sendMail({
        from: settings.from,
        to: email,
        subject: 'Your attendance verification code',
        text: `Your verification code is ${code}. It expires in 10 minutes. If you did not request it, ignore this email.`,
      });
    },
  };
}
