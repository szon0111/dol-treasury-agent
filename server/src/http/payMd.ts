export function payMd(publicUrl: string): string {
  const base = publicUrl.replace(/\/$/, "");
  const spec = {
    endpoint: `${base}/invoices`,
    method: "POST",
    auth: "Authorization: Bearer <your vendor key>",
    fields: {
      payee: "0x address that receives the payment",
      amount: 'USD as a decimal string, for example "5" or "5.25"',
      purpose: "plain text, at most 2000 characters",
    },
    status: `${base}/invoices/{invoiceId}`,
    statuses: ["pending", "voting", "approved", "paying", "paid", "rejected", "stuck", "failed"],
  };
  return `# Send an invoice to the Dol treasury

The Dol treasury agent pays vendor invoices through HSP (HashKey Settlement Platform).
Invoices inside the monthly budget are paid at once. Larger invoices wait for a vote of the backers.

## Get a key

Ask the founder for a vendor key. Send it in the \`Authorization\` header as \`Bearer <key>\`.
Without a key, the server answers 401.

## Send an invoice

\`\`\`json
${JSON.stringify(spec, null, 2)}
\`\`\`

The answer gives \`invoiceId\` and \`status\` (\`approved\` or \`voting\`).
Read the status URL every few seconds. Stop at \`paid\`, \`rejected\`, \`stuck\` or \`failed\`.
A paid invoice shows \`paymentTxHash\`.

## Rules

- Send one invoice in each request. The amount and the payee cannot change after you send them.
- Backers see the purpose text as plain text. The server never acts on it.
`;
}
