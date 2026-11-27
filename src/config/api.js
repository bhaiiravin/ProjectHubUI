const configuredApiBase = import.meta.env.VITE_API_BASE_URL?.trim().replace(/\/$/, '')

// A relative URL can be supplied when the frontend and API share an origin.
export const API_BASE_URL = configuredApiBase || 'http://localhost:5000/api'
