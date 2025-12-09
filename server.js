const express = require('express');
const axios = require('axios');
const XLSX = require('xlsx');
const cors = require('cors');
const fs = require('fs');
const path = require('path');

const app = express();
const PORT = 3000;

app.use(cors());
app.use(express.static('public'));
app.use(express.json());

// ----------------------------
// CONFIG
// ----------------------------

const COUNTRY = "USA";
const SEASONS = [2024, 2025]; // 2024-25, 2025-26

// Qualifying window (inclusive)
const WINDOW_START = new Date('2024-07-01');
const WINDOW_END = new Date('2026-01-02');

// Qualifying standards
const QUAL_STANDARDS = {
    500: { women: '42.0', men: '39.0' },
    1000: { women: '1:24.0', men: '1:17.0' },
    1500: { women: '2:10.0', men: '1:57.0' },
    3000: { women: '4:30.0', men: null },
    5000: { women: null, men: '7:02.0' },
    // Mass Start via CSV
};

const API_URL = "https://speedskatingresults.com/api/json/topn.php";
const MAX_RESULTS = 500;
const MASS_START_FILE = "mass_start_C_times.csv";

// ----------------------------
// UTILITIES
// ----------------------------

function parseTimeToSeconds(s) {
    if (!s) return Infinity;
    s = s.toString().trim().replace(/\u00a0/g, ' ').replace(/ /g, ''); // Remove non-breaking spaces
    if (!s) return Infinity;

    let sNorm = s.replace(',', '.');

    // Check for minutes:seconds (M:S) or H:M:S
    if (sNorm.includes(':')) {
        let total = 0.0;
        const parts = sNorm.split(':');
        for (let p of parts) {
            total = total * 60 + parseFloat(p || 0);
        }
        return total;
    }

    // Sometimes times are like '1.14.20' (rare but possible in some locales) -> treated as M.S.ms usually? 
    // The python script handles s_norm.count('.') >= 2 as M.S.ms
    // Let's replicate that logic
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
    // Normalize time to midnight for comparison to be safe, though ISO dates usually YYYY-MM-DD
    // JS dates compare by milliseconds.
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

// Global cache to store results temporarily
let DATA_CACHE = {
    timestamp: 0,
    data: null
};

// Helper: Sleep
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));

async function fetchApiTopN(genderCode, season, distance, country) {
    const params = {
        gender: genderCode,
        season: season,
        distance: distance,
        country: country,
        max: MAX_RESULTS
    };

    // Retry logic
    for (let i = 0; i < 3; i++) {
        try {
            const response = await axios.get(API_URL, { params, timeout: 30000 });
            if (response.status === 200) {
                return response.data;
            }
        } catch (e) {
            console.error(`Attempt ${i + 1} failed for ${genderCode} ${distance} ${season}: ${e.message}`);
        }
        await delay(1000);
    }
    return { topn: [] };
}

async function getAllQualifiers(forceRefresh = false) {
    // 5 minute cache for the dynamic part
    if (!forceRefresh && DATA_CACHE.data && (Date.now() - DATA_CACHE.timestamp < 5 * 60 * 1000)) {
        return DATA_CACHE.data;
    }

    console.log('[INFO] Fetching current season data from API...');

    let allEntries = [];
    let bestBySkater = {}; // key: gender_distance_id -> entry

    // 1. Load History (Static 2024 Data)
    try {
        const historyPath = path.join(__dirname, 'public/data/history_2024.json');
        if (fs.existsSync(historyPath)) {
            const historyData = JSON.parse(fs.readFileSync(historyPath, 'utf-8'));
            historyData.forEach(e => {
                allEntries.push(e);
                const key = `${e.gender}_${e.distance}_${e.skater_id}`;
                const prev = bestBySkater[key];
                if (!prev || e.time_seconds < prev.time_seconds) {
                    bestBySkater[key] = e;
                }
            });
            console.log(`[INFO] Loaded ${historyData.length} historical entries.`);
        }
    } catch (e) {
        console.error("Failed to load history:", e);
    }

    // 2. Fetch Active Season (2025)
    // Loop through standards
    for (const genderCode of ['f', 'm']) {
        const genderLabel = genderCode === 'f' ? 'Women' : 'Men';

        for (const [distStr, standards] of Object.entries(QUAL_STANDARDS)) {
            const distance = parseInt(distStr);
            console.log(`Processing distance: ${distStr}, Standards:`, standards);
            if (!standards) {
                // console.error(`Standards is undefined for distance ${distStr}`);
                continue;
            }
            const threshold = standards[genderCode === 'f' ? 'women' : 'men'];

            if (!threshold) continue;

            // ONLY fetch 2025 for live updates
            const currentSeason = 2025;

            // Fetch data
            const data = await fetchApiTopN(genderCode, currentSeason, distance, COUNTRY);

            const rows = data.topn || [];
            for (const row of rows) {
                const isoDate = row.date || '';
                if (!withinWindow(isoDate)) continue;

                const tStr = row.time || '';
                if (!tStr || !meetsStandard(tStr, threshold)) continue;

                const sk = row.skater || {};
                const skId = sk.id ? String(sk.id) : '';
                const name = ((sk.givenname || '') + ' ' + (sk.familyname || '')).trim() || (row.name || '').trim();

                const entry = {
                    source: 'API_Live_2025',
                    gender: genderLabel,
                    distance: `${distance}m`,
                    skater_id: skId,
                    name: name,
                    time: tStr,
                    time_seconds: parseTimeToSeconds(tStr),
                    date: isoDate,
                    location: row.location || '',
                    event: row.event || '',
                    season: currentSeason
                };

                allEntries.push(entry);

                // Track best by skater
                const key = `${genderLabel}_${distance}m_${skId}`;
                const prev = bestBySkater[key];
                if (!prev || entry.time_seconds < prev.time_seconds) {
                    bestBySkater[key] = entry;
                }
            }

            // Be nice to the API
            await delay(200);
        }
    }

    // Load Mass Start CSV if exists
    if (fs.existsSync(MASS_START_FILE)) {
        // ... (Implementation if needed, use simple split logic for CSV)
        // Keeping it simple for now, skipping CSV parsing unless specifically requested to impl full feature
        // But the user asked for "something like the following", so I should probably support it.
        const csvContent = fs.readFileSync(MASS_START_FILE, 'utf-8');
        const lines = csvContent.split('\n');
        const headers = lines[0].toLowerCase().split(',').map(h => h.trim());

        for (let i = 1; i < lines.length; i++) {
            if (!lines[i].trim()) continue;
            const row = lines[i].split(','); // Naive CSV split
            // Map headers to values
            let r = {};
            headers.forEach((h, idx) => r[h] = (row[idx] || '').trim());

            if (!r.gender || !r.name) continue;

            const entry = {
                source: 'MassStartCSV',
                gender: r.gender, // Assumes 'Women'/'Men'
                distance: 'Mass Start',
                skater_id: r.skater_id || `MS_${r.name}`,
                name: r.name,
                time: 'C Time',
                time_seconds: null,
                date: null,
                location: '',
                event: r.note || 'USS C Time',
                season: null
            };

            allEntries.push(entry);
            const key = `${entry.gender}_Mass Start_${entry.skater_id}`;
            if (!bestBySkater[key]) {
                bestBySkater[key] = entry;
            }
        }
    }

    DATA_CACHE = {
        timestamp: Date.now(),
        data: {
            allEntries,
            bestBySkater
        }
    };

    return DATA_CACHE.data;
}

app.get('/api/qualifiers', async (req, res) => {
    try {
        const force = req.query.refresh === 'true';
        const data = await getAllQualifiers(force);
        res.json(data);
    } catch (error) {
        console.error(error);
        res.status(500).json({ error: error.message });
    }
});

app.get('/api/download-excel', async (req, res) => {
    try {
        const { bestBySkater, allEntries } = await getAllQualifiers(false);

        const wb = XLSX.utils.book_new();

        // 1. Counts Sheet
        let counts = {};
        const groups = {};

        // Group best entries
        Object.values(bestBySkater).forEach(e => {
            const groupKey = JSON.stringify({ g: e.gender, d: e.distance });
            if (!groups[groupKey]) groups[groupKey] = [];
            groups[groupKey].push(e);
        });

        const sortedGroupKeys = Object.keys(groups).sort((a, b) => {
            const A = JSON.parse(a);
            const B = JSON.parse(b);
            const distOrder = ["500m", "1000m", "1500m", "3000m", "5000m", "Mass Start"];

            if (A.g !== B.g) return A.g.localeCompare(B.g); // Men vs Women
            const idxA = distOrder.indexOf(A.d);
            const idxB = distOrder.indexOf(B.d);
            return idxA - idxB;
        });

        const countRows = [];
        sortedGroupKeys.forEach(k => {
            const kObj = JSON.parse(k);
            const count = groups[k].length;
            countRows.push({
                Gender: kObj.g,
                Distance: kObj.d,
                'Unique Participants': count
            });
        });

        const wsCounts = XLSX.utils.json_to_sheet(countRows);
        XLSX.utils.book_append_sheet(wb, wsCounts, "Counts");

        // 2. Audit Sheet
        // Sort audit entries
        const sortedAll = [...allEntries].sort((a, b) => {
            if (a.gender !== b.gender) return a.gender.localeCompare(b.gender);
            if (a.distance !== b.distance) return a.distance.localeCompare(b.distance);
            return (a.time_seconds || 99999) - (b.time_seconds || 99999);
        });
        const wsAudit = XLSX.utils.json_to_sheet(sortedAll);
        XLSX.utils.book_append_sheet(wb, wsAudit, "All Entries (Audit)");

        // 3. Per Distance Sheets
        sortedGroupKeys.forEach(k => {
            const kObj = JSON.parse(k);
            const entries = groups[k];
            // Sort
            entries.sort((a, b) => (a.time_seconds || 99999) - (b.time_seconds || 99999));

            const sheetName = `${kObj.g.charAt(0)} - ${kObj.d}`;
            const simpleRows = entries.map(e => ({
                Name: e.name,
                'Skater ID': e.skater_id,
                'Best Time': e.time,
                Date: e.date,
                Location: e.location,
                Event: e.event
            }));

            const ws = XLSX.utils.json_to_sheet(simpleRows);
            XLSX.utils.book_append_sheet(wb, ws, sheetName);
        });

        const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });

        res.setHeader('Content-Disposition', 'attachment; filename="OlympicTrials_Qualifiers.xlsx"');
        res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
        res.send(buf);

    } catch (e) {
        console.error(e);
        res.status(500).send("Error generating Excel");
    }
});

if (require.main === module) {
    app.listen(PORT, () => {
        console.log(`Server running at http://localhost:${PORT}`);
    });
}

module.exports = app;
