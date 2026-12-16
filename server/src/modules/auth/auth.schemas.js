'use strict';

const { z } = require('zod');
const { email, password, name } = require('../../lib/schemas');

const totpCode = z.string().trim().regex(/^\d{6}$/, 'Enter the 6-digit code from your authenticator app');
const recoveryCode = z.string().trim().min(8).max(20);

module.exports = {
  register: z.object({ name, email, password }),
  login: z.object({ email, password: z.string().min(1, 'Password is required').max(128) }),
  loginTwoFactor: z
    .object({
      challengeToken: z.string().min(10).max(500),
      code: totpCode.optional(),
      recoveryCode: recoveryCode.optional(),
    })
    .refine((v) => v.code || v.recoveryCode, 'Enter an authentication code or a recovery code'),
  forgotPassword: z.object({ email }),
  resetPassword: z.object({ token: z.string().min(20).max(200), password }),
  enableTwoFactor: z.object({ code: totpCode }),
  disableTwoFactor: z
    .object({
      password: z.string().min(1, 'Password is required').max(128),
      code: totpCode.optional(),
      recoveryCode: recoveryCode.optional(),
    })
    .refine((v) => v.code || v.recoveryCode, 'Enter an authentication code or a recovery code'),
};
