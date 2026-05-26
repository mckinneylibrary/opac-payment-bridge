// api/process-payment.js (Node.js Serverless Function)
export default async function handler(req, res) {
    // CORS headers to allow OPAC to talk to this function
    res.setHeader('Access-Control-Allow-Origin', 'https://your-koha-opac-url.com'); // UPDATE THIS
    res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

    if (req.method === 'OPTIONS') return res.status(200).end();
    if (req.method !== 'POST') return res.status(405).json({ error: 'Method Not Allowed' });

    const { token, amount, patron_id } = req.body;

    try {
        // 1. Charge the card via USAePay Transaction API
        const usaepayResponse = await fetch('https://sandbox.usaepay.com/api/v2/transactions', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'Authorization': `Basic ${Buffer.from(process.env.USAEPAY_PRIVATE_KEY).toString('base64')}`
            },
            body: JSON.stringify({
                command: "sale",
                amount: amount,
                payment_method: { type: "card", token: token }
            })
        });

        const usaepayResult = await usaepayResponse.json();

        if (usaepayResult.result !== "Approved") {
            return res.status(400).json({ success: false, error: usaepayResult.error });
        }

        // 2. If payment clears, tell Koha to clear the fine via REST API
        // Note: You must configure a Koha API user with permission to process payments
        const kohaResponse = await fetch(`https://your-koha-staff-url.com/api/v1/patrons/${patron_id}/account/payments`, { // UPDATE THIS
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${process.env.KOHA_API_KEY}` 
            },
            body: JSON.stringify({
                amount: amount,
                payment_type: "CREDIT_CARD",
                note: `USAePay Trans ID: ${usaepayResult.refnum}`
            })
        });

        if (!kohaResponse.ok) {
             // Edge case: Card charged, but Koha failed to update. 
             // In production, log this so staff can manually clear the fine!
             console.error(`Koha update failed for patron ${patron_id}. Trans ID: ${usaepayResult.refnum}`);
        }

        // 3. Return success to the OPAC
        return res.status(200).json({ 
            success: true, 
            transaction_id: usaepayResult.refnum 
        });

    } catch (error) {
        return res.status(500).json({ success: false, error: 'Internal Server Error' });
    }
}
