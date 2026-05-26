// api/process-payment.js (Node.js Serverless Function)
export default async function handler(req, res) {
    // CORS headers
    res.setHeader('Access-Control-Allow-Origin', 'https://staff.mckinney.bywatersolutions.com'); // UPDATE THIS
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

        // 2. Perform OAuth Handshake to get the temporary Koha Bearer Token
        const kohaAuthResponse = await fetch('https://staff.mckinney.bywatersolutions.com/api/v1/oauth/token', { // UPDATE THIS
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: new URLSearchParams({
                grant_type: 'client_credentials',
                client_id: process.env.KOHA_CLIENT_ID,
                client_secret: process.env.KOHA_CLIENT_SECRET
            })
        });

        const kohaAuthData = await kohaAuthResponse.json();
        const bearerToken = kohaAuthData.access_token;

        if (!bearerToken) {
            console.error("Failed to retrieve Koha access token.");
            return res.status(500).json({ success: false, error: 'Library system authentication failed' });
        }

        // 3. Use the temporary Bearer Token to tell Koha to clear the fine
        const kohaResponse = await fetch(`https://staff.mckinney.bywatersolutions.com/api/v1/patrons/${patron_id}/account/payments`, { // UPDATE THIS
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${bearerToken}` 
            },
            body: JSON.stringify({
                amount: amount,
                payment_type: "CREDIT_CARD",
                note: `USAePay Trans ID: ${usaepayResult.refnum}`
            })
        });

        if (!kohaResponse.ok) {
             console.error(`Koha update failed for patron ${patron_id}. Trans ID: ${usaepayResult.refnum}`);
        }

        // 4. Return success to the OPAC
        return res.status(200).json({ 
            success: true, 
            transaction_id: usaepayResult.refnum 
        });

    } catch (error) {
        return res.status(500).json({ success: false, error: 'Internal Server Error' });
    }
}
