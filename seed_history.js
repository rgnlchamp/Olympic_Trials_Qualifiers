const axios = require('axios');
const fs = require('fs');
const path = require('path');

// CONFIG
const COUNTRY = "USA";
const SEASON_TO_SEED = 2024; // 2024-25 Season
const WINDOW_START = new Date('2024-07-01');
const WINDOW_END = new Date('2026-01-02');
const API_URL = "https://speedskatingresults.com/api/json/topn.php";
const MAX_RESULTS = 500;
const OUTPUT_FILE = path.join(__dirname, 'public/data/history_2024.json');

const QUAL_STANDARDS = {
    500: { women: '42.0', men: '39.0' },
    1000: { women: '1:24.0', men: '1:17.0' },
    1500: { women: '2:10.0', men: '1:57.0' },
    3000: { women: '4:30.0', men: null },
    5000: { women: null, men: '7:02.0' },
    // Mass Start NOT handled here in seed script
};

// HELPER FUNCTIONS
function parseTimeToSeconds(s) {
    if (!s) return Infinity;
    s = s.toString().trim().replace(/\u00a0/g, ' ').replace(/ /g, '');
    if (!s) return Infinity;
    let sNorm = s.replace(',', '.');
    if (sNorm.includes(':')) {
        let total = 0.0;
        const parts = sNorm.split(':');
        for (let p of parts) total = total * 60 + parseFloat(p || 0);
        return total;
    }
    if ((sNorm.match(/\./g) || []).length >= 2) {
        const first = sNorm.indexOf('.');
        const minutes = parseInt(sNorm.substring(0, first) || '0', 10);
        const seconds = parseFloat(sNorm.substring(first + 1) || '0.0');
        return minutes * 60 + seconds;
    }
    return parseFloat(sNorm);
}

function withinWindow(isoDate) {
    if (!isoDate) return false;
    const d = new Date(isoDate);
    return d >= WINDOW_START && d <= WINDOW_END;
}

function meetsStandard(timeStr, thresholdStr) {
    if (!thresholdStr) return false;
    try {
        return parseTimeToSeconds(timeStr) <= parseTimeToSeconds(thresholdStr);
    } catch (e) {
        return false;
    }
}

const delay = ms => new Promise(resolve => setTimeout(resolve, ms));

async function fetchApiTopN(genderCode, season, distance, country) {
    const params = { gender: genderCode, season, distance, country, max: MAX_RESULTS };
    for (let i = 0; i < 3; i++) {
        try {
            const response = await axios.get(API_URL, { params, timeout: 30000 });
            if (response.status === 200) return response.data;
        } catch (e) {
            console.error(`Attempt ${i + 1} failed: ${e.message}`);
        }
        await delay(1000);
    }
    return { topn: [] };
}

async function seedHistory() {
    console.log(`[SEED] Starting history seed for season ${SEASON_TO_SEED}...`);
    let entries = [];

    for (const genderCode of ['f', 'm']) {
        const genderLabel = genderCode === 'f' ? 'Women' : 'Men';
        for (const [distStr, standards] of Object.entries(QUAL_STANDARDS)) {
            if (!standards) continue;
            const distance = parseInt(distStr);
            const threshold = standards[genderCode === 'f' ? 'women' : 'men'];
            if (!threshold) continue;

            console.log(`Fetching ${genderLabel} ${distance}m...`);
            const data = await fetchApiTopN(genderCode, SEASON_TO_SEED, distance, COUNTRY);

            const rows = data.topn || [];
            let count = 0;
            for (const row of rows) {
                const isoDate = row.date || '';
                if (!withinWindow(isoDate)) continue;
                const tStr = row.time || '';
                if (!meetsStandard(tStr, threshold)) continue;

                const sk = row.skater || {};
                const skId = sk.id ? String(sk.id) : '';
                const name = ((sk.givenname || '') + ' ' + (sk.familyname || '')).trim() || (row.name || '').trim();

                entries.push({
                    source: 'API_History_2024',
                    gender: genderLabel,
                    distance: `${distance}m`,
                    skater_id: skId,
                    name: name,
                    time: tStr,
                    time_seconds: parseTimeToSeconds(tStr),
                    date: isoDate,
                    location: row.location || '',
                    event: row.event || '',
                    season: SEASON_TO_SEED
                });
                count++;
            }
            console.log(` > Found ${count} entries.`);
            await delay(200);
        }
    }

    // Ensure dir exists
    const dir = path.dirname(OUTPUT_FILE);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });

    fs.writeFileSync(OUTPUT_FILE, JSON.stringify(entries, null, 2));
    console.log(`[SEED] Successfully wrote ${entries.length} entries to ${OUTPUT_FILE}`);
}

seedHistory();
