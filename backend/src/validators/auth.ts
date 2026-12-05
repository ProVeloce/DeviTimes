import { z } from 'zod';

const userIdentifierSchema = z
  .string()
  .trim()
  .min(1, 'Username is required')
  .max(254)
  .refine((value) => !/\s/.test(value), 'Username cannot contain spaces')
  .transform((value) => value.toLowerCase());

const optionalUsernameSchema = z.preprocess(
  (value) => (typeof value === 'string' && value.trim() === '' ? undefined : value),
  z
    .string()
    .trim()
    .min(1, 'Username is required')
    .max(100)
    .refine((value) => !/\s/.test(value), 'Username cannot contain spaces')
    .transform((value) => value.toLowerCase())
    .optional()
);

export const loginSchema = z.object({
  username: z.string().min(1, 'Username is required'),
  password: z.string().min(1, 'Password is required'),
});

const optionalEmailOrIdentifierSchema = z.preprocess(
  (value) => (typeof value === 'string' && value.trim() === '' ? undefined : value),
  userIdentifierSchema.optional()
);

const optionalBranchIdSchema = z.preprocess(
  (value) => (typeof value === 'string' && value.trim() === '' ? undefined : value),
  z.string().trim().min(1).max(128).optional()
);

export const createUserSchema = z
  .object({
    email: optionalEmailOrIdentifierSchema,
    username: optionalUsernameSchema,
    password: z.string().min(6).max(128),
    name: z.string().trim().min(2).max(100),
    role: z.enum(['ADMIN', 'CASHIER']).optional(),
    branchId: optionalBranchIdSchema,
    isActive: z.boolean().optional(),
  })
  .refine((data) => Boolean(data.email || data.username), {
    message: 'Either username or email is required',
    path: ['email'],
  });

export const updateUserSchema = z
  .object({
    email: optionalEmailOrIdentifierSchema,
    username: optionalUsernameSchema,
    password: z.string().min(6).max(128).optional(),
    name: z.string().trim().min(2).max(100),
    role: z.enum(['ADMIN', 'CASHIER']),
    branchId: optionalBranchIdSchema,
    isActive: z.boolean(),
  })
  .refine((data) => Boolean(data.email || data.username), {
    message: 'Either username or email is required',
    path: ['email'],
  });

export const updateProfileSchema = z
  .object({
    name: z.string().trim().min(2).max(100),
    currentPassword: z.string().min(1).max(128).optional(),
    newPassword: z.string().min(6).max(128).optional(),
  })
  .refine((data) => !data.currentPassword || data.newPassword, {
    message: 'A new password is required when the current password is provided',
    path: ['newPassword'],
  });

export const changeEmailSchema = z.object({
  email: z.string().trim().email().max(254).transform((value) => value.toLowerCase()),
  code: z.string().min(1).max(4096),
});

export const changeUsernameSchema = z
  .object({
    username: userIdentifierSchema,
    confirmUsername: userIdentifierSchema,
  })
  .refine((data) => data.username === data.confirmUsername, {
    message: 'Usernames do not match',
    path: ['confirmUsername'],
  });
