const PUBLIC_EMAIL_DOMAINS = new Set([
	'gmail.com', 'googlemail.com', 'outlook.com', 'hotmail.com', 'live.com',
	'yahoo.com', 'yahoo.co.in', 'icloud.com', 'me.com', 'aol.com',
	'proton.me', 'protonmail.com', 'zoho.com', 'gmx.com', 'rediffmail.com', 'yandex.com',
]);

export const isPublicEmailDomain = (domain: string): boolean =>
	PUBLIC_EMAIL_DOMAINS.has(domain.toLowerCase());
