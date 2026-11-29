// Generates one independently importable n8n workflow per notification type.
import fs from 'node:fs';
const defs = [
  ['BOOKING_CONFIRMATION', 'Booking confirmation', { minutes: 5 }, 'Every 5 minutes'],
  ['PICKUP_REMINDER', 'Pickup reminder', { minutes: 30 }, 'Every 30 minutes (messages go out 3h before pickup)'],
  ['RETURN_REMINDER', 'Return reminder', { minutes: 30 }, 'Every 30 minutes (3h before return)'],
  ['OVERDUE_ALERT', 'Overdue rental alert', { minutes: 60 }, 'Hourly, one alert per rental per day'],
  ['PENDING_PAYMENT', 'Pending payment reminder', { cron: '0 10 * * *' }, 'Daily 10:00, at most weekly per booking'],
  ['DOC_EXPIRY', 'Document expiry alert', { cron: '0 9 * * *' }, 'Daily 09:00 (30 days, 7 days, expired)'],
  ['MAINTENANCE_REMINDER', 'Maintenance reminder', { cron: '15 9 * * *' }, 'Daily 09:15'],
  ['RECEIPT', 'Digital receipt delivery', { minutes: 10 }, 'Every 10 minutes after a rental completes'],
  ['DAILY_REPORT', 'Daily owner report', { cron: '0 21 * * *' }, 'Daily 21:00'],
  ['WEEKLY_REPORT', 'Weekly business report', { cron: '0 20 * * 0' }, 'Sundays 20:00'],
];
for (const [tpl, name, sched, note] of defs) {
  const rule = sched.minutes ? { interval: [{ field: 'minutes', minutesInterval: sched.minutes }] } : { interval: [{ field: 'cronExpression', expression: sched.cron }] };
  const wf = {
    name: `RentalOS - ${name}`,
    nodes: [
      { parameters: { rule }, id: 'trigger', name: 'Schedule', type: 'n8n-nodes-base.scheduleTrigger', typeVersion: 1.2, position: [0, 0] },
      { parameters: { assignments: { assignments: [
        { id: 'a1', name: 'appUrl', value: 'https://CONFIGURE-YOUR-RENTALOS-URL', type: 'string' },
        { id: 'a2', name: 'automationSecret', value: 'CONFIGURE-N8N_WEBHOOK_SECRET', type: 'string' }] } }, id: 'config', name: 'Config (edit me)', type: 'n8n-nodes-base.set', typeVersion: 3.4, position: [220, 0] },
      { parameters: { method: 'POST', url: '={{ $json.appUrl }}/api/automation/run', sendHeaders: true, headerParameters: { parameters: [{ name: 'x-automation-secret', value: '={{ $json.automationSecret }}' }] },
        sendBody: true, specifyBody: 'json', jsonBody: `={ "template": "${tpl}" }`, options: { timeout: 30000 } },
        id: 'run', name: 'Generate and deliver', type: 'n8n-nodes-base.httpRequest', typeVersion: 4.2, position: [440, 0], retryOnFail: true, maxTries: 3, waitBetweenTries: 5000, onError: 'continueErrorOutput' },
      { parameters: {}, id: 'ok', name: 'Done (status in output)', type: 'n8n-nodes-base.noOp', typeVersion: 1, position: [680, -60] },
      { parameters: {}, id: 'fail', name: 'FAILED after retries (connect an alert node)', type: 'n8n-nodes-base.noOp', typeVersion: 1, position: [680, 80] },
    ],
    connections: {
      Schedule: { main: [[{ node: 'Config (edit me)', type: 'main', index: 0 }]] },
      'Config (edit me)': { main: [[{ node: 'Generate and deliver', type: 'main', index: 0 }]] },
      'Generate and deliver': { main: [[{ node: 'Done (status in output)', type: 'main', index: 0 }], [{ node: 'FAILED after retries (connect an alert node)', type: 'main', index: 0 }]] },
    },
    settings: { executionOrder: 'v1' }, meta: { description: `${note}. Messages are generated with a unique dedupe key (no duplicates on re-run) and delivery status is stored in RentalOS. WhatsApp stays PENDING_CONFIG until credentials exist.` },
  };
  fs.writeFileSync(`n8n/${tpl.toLowerCase()}.json`, JSON.stringify(wf, null, 2));
}
console.log('generated', defs.length);
