const app = {
    data: null,
    computedData: null,

    init: async function () {
        this.setLoading(true);
        try {
            const response = await fetch('/api/qualifiers');
            if (!response.ok) throw new Error('Network response was not ok');
            this.data = await response.json();
            this.render();
            this.setLoading(false);
        } catch (error) {
            console.error(error);
            document.getElementById('loadingState').classList.add('hidden');
            document.getElementById('errorState').classList.remove('hidden');
            document.getElementById('errorText').innerText = error.message || 'Error fetching data';
        }
    },

    setLoading: function (isLoading) {
        const loading = document.getElementById('loadingState');
        const dashboard = document.getElementById('dashboardState');
        const error = document.getElementById('errorState');

        if (isLoading) {
            loading.classList.remove('hidden');
            dashboard.classList.add('hidden');
            error.classList.add('hidden');
        } else {
            loading.classList.add('hidden');
            dashboard.classList.remove('hidden');
        }
    },

    refresh: async function () {
        this.setLoading(true);
        try {
            const response = await fetch('/api/qualifiers?refresh=true');
            this.data = await response.json();
            this.render();
            this.setLoading(false);
        } catch (error) {
            console.error(error);
            document.getElementById('loadingState').classList.add('hidden');
            alert("Failed to refresh data: " + error.message);
            document.getElementById('dashboardState').classList.remove('hidden');
        }
    },

    download: async function () {
        const btn = document.getElementById('downloadBtn');
        const originalText = btn.innerHTML;
        btn.innerHTML = '<span class="material-icons-round">hourglass_empty</span> Generating...';
        btn.style.opacity = '0.7';
        btn.disabled = true;

        try {
            const response = await fetch('/api/download-excel');
            if (!response.ok) throw new Error('Server returned ' + response.status);

            const blob = await response.blob();
            const url = window.URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = "OlympicTrials_Qualifiers.xlsx";
            document.body.appendChild(a);
            a.click();
            window.URL.revokeObjectURL(url);
            a.remove();
        } catch (error) {
            console.error(error);
            alert("Error downloading file: " + error.message);
        } finally {
            btn.innerHTML = originalText;
            btn.style.opacity = '1';
            btn.disabled = false;
        }
    },

    render: function () {
        if (!this.data) return;

        // Process Data
        // Convert bestBySkater object values to array
        const bestEntries = Object.values(this.data.bestBySkater);

        const menEntries = bestEntries.filter(e => e.gender === 'Men');
        const womenEntries = bestEntries.filter(e => e.gender === 'Women');

        // Update Stats
        const menUnique = new Set(menEntries.map(e => e.skater_id || e.name));
        const womenUnique = new Set(womenEntries.map(e => e.skater_id || e.name));

        document.getElementById('countMen').innerText = menUnique.size;
        document.getElementById('countWomen').innerText = womenUnique.size;
        document.getElementById('countSlots').innerText = bestEntries.length;

        // Group by Distance
        const menByDist = this.groupByDistance(menEntries);
        const womenByDist = this.groupByDistance(womenEntries);

        // Store computed data FIRST
        this.computedData = {
            men: menByDist,
            women: womenByDist,
            audit: this.data.allEntries
        };

        // THEN Render Tab
        this.switchTab('ev-women');
    },

    groupByDistance: function (entries) {
        const groups = {};
        const order = ["500m", "1000m", "1500m", "3000m", "5000m", "Mass Start"];

        entries.forEach(e => {
            if (!groups[e.distance]) groups[e.distance] = [];
            groups[e.distance].push(e);
        });

        // Sort inside groups
        Object.keys(groups).forEach(k => {
            if (k === "Mass Start") {
                groups[k].sort((a, b) => a.name.localeCompare(b.name));
            } else {
                groups[k].sort((a, b) => (a.time_seconds || 99999) - (b.time_seconds || 99999));
            }
        });

        // Return ordered array of [distanceName, entries]
        return order
            .filter(d => groups[d])
            .map(d => ({ distance: d, entries: groups[d] }));
    },

    switchTab: function (tabId) {
        // Update Buttons
        document.querySelectorAll('.tab-btn').forEach(b => {
            b.classList.toggle('active', b.dataset.tab === tabId);
        });

        const content = document.getElementById('contentArea');
        content.innerHTML = '';

        if (!this.computedData) return;

        if (tabId === 'ev-women') {
            this.renderEventList(this.computedData.women, 'women');
        } else if (tabId === 'ev-men') {
            this.renderEventList(this.computedData.men, 'men');
        } else if (tabId === 'ev-audit') {
            this.renderAuditTable(this.computedData.audit);
        }
    },

    renderEventList: function (groups, genderClass) {
        const container = document.getElementById('contentArea');

        groups.forEach(group => {
            const section = document.createElement('div');
            section.className = 'event-section';

            const count = group.entries.length;

            section.innerHTML = `
                <div class="event-header">
                    <div class="event-title">
                        ${group.distance}
                        <span class="badge ${genderClass}">${count} Qualified</span>
                    </div>
                </div>
                <div class="table-wrapper">
                    <table>
                        <thead>
                            <tr>
                                <th style="width: 50px;">#</th>
                                <th>Name</th>
                                <th>Time</th>
                                <th>Date</th>
                                <th>Location</th>
                            </tr>
                        </thead>
                        <tbody>
                            ${group.entries.map((e, idx) => `
                                <tr>
                                    <td style="color: var(--text-muted);">${idx + 1}</td>
                                    <td>
                                        <div style="font-weight: 600;">${e.name}</div>
                                        ${e.skater_id ? `<span class="small-meta">ID: ${e.skater_id}</span>` : ''}
                                    </td>
                                    <td class="time-cell">${e.time}</td>
                                    <td>
                                        ${e.date}
                                        <span class="small-meta">${e.season || ''}</span>
                                    </td>
                                    <td style="color: var(--text-muted);">${e.location}</td>
                                </tr>
                            `).join('')}
                        </tbody>
                    </table>
                </div>
            `;
            container.appendChild(section);
        });
    },

    renderAuditTable: function (entries) {
        const container = document.getElementById('contentArea');
        const section = document.createElement('div');
        section.className = 'event-section';

        // Limit to first 500 for perf logic if needed, but modern browsers ok with 2000 rows usually.
        // Let's sort audit by date desc
        const sorted = [...entries].sort((a, b) => new Date(b.date) - new Date(a.date));

        section.innerHTML = `
             <div class="event-header">
                <div class="event-title">
                    Audit Log
                    <span class="badge" style="background: rgba(255,255,255,0.1); color: white;">${entries.length} Entries</span>
                </div>
            </div>
            <div class="table-wrapper">
                <table>
                    <thead>
                        <tr>
                            <th>Gender</th>
                            <th>Event</th>
                            <th>Name</th>
                            <th>Time</th>
                            <th>Date</th>
                            <th>Source</th>
                        </tr>
                    </thead>
                    <tbody>
                        ${sorted.map(e => `
                            <tr>
                                <td>${e.gender}</td>
                                <td>${e.distance}</td>
                                <td>${e.name}</td>
                                <td class="time-cell">${e.time}</td>
                                <td>${e.date}</td>
                                <td style="font-size: 0.8em; color: var(--text-muted);">${e.source}</td>
                            </tr>
                        `).join('')}
                    </tbody>
                </table>
             </div>
        `;
        container.appendChild(section);
    }
};

// Listeners
document.addEventListener('DOMContentLoaded', () => {
    app.init();

    document.getElementById('refreshBtn').addEventListener('click', () => app.refresh());
    document.getElementById('downloadBtn').addEventListener('click', () => app.download());

    document.querySelectorAll('.tab-btn').forEach(btn => {
        btn.addEventListener('click', (e) => {
            app.switchTab(e.target.dataset.tab);
        });
    });
});
