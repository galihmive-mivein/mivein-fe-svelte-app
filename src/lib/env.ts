// src/lib/env.ts
const API_BASE_URL = import.meta.env.VITE_API_BASE_URL || 'http://localhost:3000';

export const env = {
	API_BASE_URL: API_BASE_URL.replace(/\/$/, '')
};
