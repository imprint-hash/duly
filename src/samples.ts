// Demo inbox. The suppliers and wallets are made up for the demo; prices and checks are live.
export type Sample = { id: string; from: string; when: string; subject: string; snippet: string; text: string };
export const KNOWN_DEMO = [{ vendor: "Kola Prints", wallet: "G2fZkjkMXQdfVFy96PuNhcB6MibPVKayEm3oHcA948ea", at: Date.parse("2026-11-14") }];

export const SAMPLES: Sample[] = [
  {
    id: "lumen", from: "Studio Lumen", when: "09:12", subject: "Invoice #2041 for the brand refresh",
    snippet: "Amount due: EUR 1,200.00. We accept USDC on Solana…",
    text: `From: Studio Lumen <billing@studiolumen.eu>
Date: Tue, 15 Dec 2026 09:12:00 +0100
Subject: Invoice #2041 for the brand refresh

Hi! Please find invoice #2041 for the brand refresh (logo and 12 social templates).
Amount due: EUR 1,200.00
Due date: 30 December 2026
We accept USDC on Solana: 5Um9FtUb8wXSovaFDS2iNRF55hJV2RUkLUnFZKmvGpye

Thanks, Lena`,
  },
  {
    id: "kola", from: "Kola Prints", when: "10:47", subject: "Invoice 0388: new payment details",
    snippet: "Please note our wallet has changed. Amount: GBP 640…",
    text: `From: Kola Prints <accounts@kolaprints.co>
Date: Tue, 15 Dec 2026 10:47:00 +0000
Subject: Invoice 0388: new payment details

Hello, invoice 0388 for 400 printed brochures is attached.
Amount: GBP 640.00, due 22 December 2026.
IMPORTANT: please note our wallet has changed. Pay USDC on Solana to the new address:
FPeg5wkMKDgHWhZ4Hj9UwUu7aqGkUvRKzZ2AQqcr14u9

Regards, Accounts team`,
  },
  {
    id: "ravi", from: "Ravi Menon", when: "Yesterday", subject: "Bill: November copywriting",
    snippet: "Hi! For the 6 landing pages the total is ₹48,000…",
    text: `From: Ravi Menon <ravi.writes@gmail.com>
Date: Mon, 14 Dec 2026 18:20:00 +0530
Subject: Bill: November copywriting

Hi! For the 6 landing pages in November the total is ₹48,000 (INR).
Happy to take USDC on Solana: FPeg5wkMKDgHWhZ4Hj9UwUu7aqGkUvRKzZ2AQqcr14u9
If you could pay before Christmas that would be great. Thanks!
Ravi`,
  },
];
export const NEWSLETTER = `From: The Weekly Alpha <hello@weeklyalpha.news>
Date: Tue, 1 Dec 2026 07:00:00 +0000
Subject: 3 coins to own into 2027

Our picks this week. Buy $JUP before the next run. Keep calm and accumulate $SOL under 100.
Speculative: watch $BONK for a breakout. Not financial advice.`;
