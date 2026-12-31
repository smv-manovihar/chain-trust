import client from './client';
import { 
  AuthResponse, 
  User, 
  EmailVerificationOTP, 
  ResendVerificationData, 
  EmailVerificationResponse 
} from '../types/auth.types';

export async function login(email: string, password: string, signal?: AbortSignal): Promise<AuthResponse> {
  const response = await client.post<AuthResponse>('/auth/login', { email, password }, { signal });
  return response.data;
}

export async function register(userData: {
  email: string;
  password: string;
  name: string;
  role?: 'customer' | 'manufacturer';
  phoneNumber?: string;
  address?: string;
  city?: string;
  postalCode?: string;
  country?: string;
  companyName?: string;
  website?: string;
  industry_registration?: string;
}, signal?: AbortSignal): Promise<AuthResponse> {
  const response = await client.post<AuthResponse>('/auth/register', userData, { signal });
  return response.data;
}

export async function setupAccount(data: {
  userId: string;
  companyId: string;
  otp: string;
  password: string;
  name?: string;
  phoneNumber?: string;
  address?: string;
  city?: string;
  postalCode?: string;
  country?: string;
}, signal?: AbortSignal): Promise<AuthResponse> {
  const response = await client.post<AuthResponse>('/auth/setup-account', data, { signal });
  return response.data;
}

export async function getCurrentUser(signal?: AbortSignal): Promise<{ user: User; accessToken?: string } | null> {
  try {
    const response = await client.get<{ user: User; accessToken?: string }>('/auth/me', { signal });
    return response.data;
  } catch (error: any) {
    // Only a 401 means signed out; anything else says nothing about the session
    if (error.status === 401) return null;
    throw error;
  }
}

export async function logout(signal?: AbortSignal): Promise<void> {
  await client.post('/auth/logout', {}, { signal });
}

export interface DeviceSession {
  id: string;
  deviceName: string;
  browser: string | null;
  ipAddress: string;
  isCurrent: boolean;
  lastUsed: string;
}

export async function getDevices(signal?: AbortSignal): Promise<DeviceSession[]> {
  const response = await client.get<{ devices: DeviceSession[] }>('/auth/devices', { signal });
  return response.data.devices;
}

export async function logoutDevice(deviceId: string, signal?: AbortSignal): Promise<void> {
  await client.delete(`/auth/devices/${deviceId}`, { signal });
}

export async function logoutAllDevices(signal?: AbortSignal): Promise<void> {
  await client.delete('/auth/devices', { signal });
}

export async function deleteAccount(signal?: AbortSignal): Promise<void> {
  await client.delete('/auth/me', { signal });
}

export async function verifyEmailWithOTP(data: EmailVerificationOTP, signal?: AbortSignal): Promise<AuthResponse> {
  const response = await client.post<AuthResponse>('/auth/verify-email/otp', data, { signal });
  return response.data;
}

export async function resendVerificationEmail(data: ResendVerificationData, signal?: AbortSignal): Promise<EmailVerificationResponse> {
  const response = await client.post<EmailVerificationResponse>('/auth/resend-verification', data, { signal });
  return response.data;
}

export async function verifyEmailWithToken(token: string, signal?: AbortSignal): Promise<AuthResponse> {
  const response = await client.get<AuthResponse>(`/auth/verify-email/${token}`, { signal });
  return response.data;
}

export async function changeEmail(oldEmail: string, newEmail: string): Promise<any> {
  const response = await client.post('/auth/change-email', { oldEmail, newEmail });
  return response.data;
}

export async function requestPasswordReset(email: string, signal?: AbortSignal): Promise<{ message: string }> {
  const response = await client.post<{ message: string }>('/auth/forgot-password', { email }, { signal });
  return response.data;
}

export async function resetPassword(data: {
  email: string;
  otp: string;
  newPassword: string;
}, signal?: AbortSignal): Promise<{ message: string }> {
  const response = await client.post<{ message: string }>('/auth/reset-password', data, { signal });
  return response.data;
}
