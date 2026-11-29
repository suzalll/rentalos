export function integrationStatus() {
  return [
    { name: 'WhatsApp Business API', state: process.env.WHATSAPP_TOKEN && process.env.WHATSAPP_PHONE_NUMBER_ID ? 'CONFIGURED (UNTESTED)' : 'PENDING CONFIGURATION' },
    { name: 'AI language model', state: process.env.LLM_API_KEY ? 'CONFIGURED (UNTESTED)' : 'PENDING CONFIGURATION (rules mode active)' },
    { name: 'n8n automation', state: process.env.N8N_WEBHOOK_SECRET ? 'CONFIGURED (UNTESTED)' : 'PENDING CONFIGURATION' },
    { name: 'File storage', state: process.env.DATABASE_MODE === 'supabase' ? (process.env.SUPABASE_SERVICE_KEY ? 'CONFIGURED (UNTESTED)' : 'PENDING CONFIGURATION') : 'CONNECTED' },
  ];
}
