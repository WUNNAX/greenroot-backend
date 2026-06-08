const express = require('express');
const cors = require('cors');
const fs = require('fs');
const path = require('path');

const app = express();
app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// ============================================
// DATA STORAGE
// ============================================
const DATA_FILE = './greenroot_data.json';

function initData() {
    if (!fs.existsSync(DATA_FILE)) {
        const initialData = {
            users: {},
            campaigns: [],
            completions: [],
            engagement: [],
            views: [],
            referrals: [],
            stats: {
                total_actions: 0,
                total_unlocks: 0,
                total_views: 0,
                total_referrals: 0,
                total_points_awarded: 0
            },
            config: {
                point_values: {
                    visit: 1,
                    like: 3,
                    follow: 8,
                    share: 12,
                    referral: 25,
                    watch_30s: 5
                },
                levels: {
                    bronze: 0,
                    silver: 50,
                    gold: 150,
                    elite: 500
                }
            }
        };
        
        // Default campaign
        initialData.campaigns.push({
            id: 1,
            artist_name: 'RealestmAdet',
            campaign_name: 'Official Music Promotion',
            tasks: ['facebook', 'instagram', 'tiktok', 'youtube'],
            active: true,
            budget: 100,
            priority_weight: 5,
            duration_days: 7,
            reward_per_action: 2,
            created_at: new Date().toISOString()
        });
        
        fs.writeFileSync(DATA_FILE, JSON.stringify(initialData, null, 2));
    }
}
initData();

function readData() { return JSON.parse(fs.readFileSync(DATA_FILE)); }
function writeData(data) { fs.writeFileSync(DATA_FILE, JSON.stringify(data, null, 2)); }

// ============================================
// HELPER FUNCTIONS
// ============================================

function calculateLevel(points) {
    const levels = { bronze: 0, silver: 50, gold: 150, elite: 500 };
    if (points >= levels.elite) return { name: 'elite', icon: '💎', next: null };
    if (points >= levels.gold) return { name: 'gold', icon: '🥇', next: levels.elite - points };
    if (points >= levels.silver) return { name: 'silver', icon: '🥈', next: levels.gold - points };
    return { name: 'bronze', icon: '🥉', next: levels.silver - points };
}

function updateStreak(user) {
    const today = new Date().toDateString();
    const lastActive = user.last_active ? new Date(user.last_active).toDateString() : null;
    
    if (lastActive === today) return user.streak;
    if (lastActive && new Date(user.last_active).getTime() + 86400000 > Date.now()) {
        user.streak = (user.streak || 0) + 1;
    } else {
        user.streak = 1;
    }
    user.last_streak_date = today;
    return user.streak;
}

// ============================================
// API ENDPOINTS
// ============================================

// Track user session
app.post('/api/track/user', (req, res) => {
    const { userId, campaignId = 1, referrer } = req.body;
    const data = readData();
    const now = new Date().toISOString();
    
    if (!data.users[userId]) {
        data.users[userId] = {
            id: userId,
            first_seen: now,
            last_active: now,
            total_actions: 0,
            campaigns_completed: 0,
            points: 0,
            level: 'bronze',
            streak: 0,
            referrals: 0,
            referred_by: referrer || null,
            tasks_completed: [],
            campaign_completed: false
        };
        
        // Handle referral reward
        if (referrer && data.users[referrer]) {
            data.referrals.push({
                referrer: referrer,
                referred: userId,
                points_awarded: 25,
                timestamp: now
            });
            data.users[referrer].points += 25;
            data.users[referrer].referrals++;
            data.stats.total_referrals++;
            data.stats.total_points_awarded += 25;
        }
    }
    
    data.users[userId].last_active = now;
    data.views.push({ user_id: userId, campaign_id: campaignId, viewed_at: now });
    data.stats.total_views++;
    
    // Award points for visit
    const visitPoints = data.config.point_values.visit;
    data.users[userId].points += visitPoints;
    data.stats.total_points_awarded += visitPoints;
    data.users[userId].level = calculateLevel(data.users[userId].points).name;
    
    writeData(data);
    res.json({ success: true, user: data.users[userId] });
});

// Track engagement action
app.post('/api/track/engagement', (req, res) => {
    const { userId, campaignId, actionType, taskName, allTasksCompleted = false } = req.body;
    const data = readData();
    const pointValue = data.config.point_values[actionType] || data.config.point_values.follow;
    
    data.engagement.push({
        user_id: userId,
        campaign_id: campaignId,
        action_type: actionType,
        task_name: taskName,
        points: pointValue,
        engaged_at: new Date().toISOString()
    });
    
    if (data.users[userId]) {
        data.users[userId].points += pointValue;
        data.users[userId].total_actions++;
        data.stats.total_actions++;
        data.stats.total_points_awarded += pointValue;
        
        if (!data.users[userId].tasks_completed.includes(taskName)) {
            data.users[userId].tasks_completed.push(taskName);
        }
        
        if (allTasksCompleted && !data.users[userId].campaign_completed) {
            data.completions.push({
                user_id: userId,
                campaign_id: campaignId,
                completed_at: new Date().toISOString()
            });
            data.users[userId].campaigns_completed++;
            data.users[userId].campaign_completed = true;
            data.stats.total_unlocks++;
            
            // Bonus points for completing campaign
            data.users[userId].points += 50;
            data.stats.total_points_awarded += 50;
        }
        
        // Update streak
        updateStreak(data.users[userId]);
        data.users[userId].level = calculateLevel(data.users[userId].points).name;
    }
    
    writeData(data);
    res.json({ success: true, points_awarded: pointValue, user: data.users[userId] });
});

// Get campaign stats
app.get('/api/stats/:campaignId', (req, res) => {
    const data = readData();
    const uniqueVisitors = new Set(data.views.map(v => v.user_id)).size;
    const completions = data.completions.filter(c => c.campaign_id == req.params.campaignId).length;
    const totalPoints = data.stats.total_points_awarded;
    const completionRate = uniqueVisitors > 0 ? Math.round((completions / uniqueVisitors) * 100) : 0;
    
    // Calculate viral coefficient (K-factor)
    const referrals = data.referrals.length;
    const kFactor = uniqueVisitors > 0 ? (referrals / uniqueVisitors).toFixed(2) : 0;
    
    res.json({
        unique_visitors: uniqueVisitors,
        completions: completions,
        total_actions: data.stats.total_actions,
        completion_rate: completionRate,
        total_points: totalPoints,
        total_referrals: referrals,
        viral_coefficient: parseFloat(kFactor)
    });
});

// Get leaderboard
app.get('/api/leaderboard', (req, res) => {
    const data = readData();
    const leaderboard = Object.values(data.users)
        .sort((a, b) => b.points - a.points)
        .slice(0, 10)
        .map(u => ({
            id: u.id.slice(0, 10) + '...',
            points: u.points,
            level: u.level,
            streak: u.streak,
            referrals: u.referrals
        }));
    res.json(leaderboard);
});

// Get user profile
app.get('/api/user/:userId', (req, res) => {
    const data = readData();
    const user = data.users[req.params.userId];
    if (user) {
        const levelInfo = calculateLevel(user.points);
        res.json({
            ...user,
            next_level_points: levelInfo.next,
            level_icon: levelInfo.icon
        });
    } else {
        res.status(404).json({ error: 'User not found' });
    }
});

// Get all campaigns (with bidding priority)
app.get('/api/campaigns', (req, res) => {
    const data = readData();
    const sorted = [...data.campaigns].sort((a, b) => b.priority_weight - a.priority_weight);
    res.json(sorted);
});

// Create campaign
app.post('/api/campaigns', (req, res) => {
    const { artist_name, campaign_name, tasks, budget, priority_weight, duration_days, reward_per_action } = req.body;
    const data = readData();
    
    const newCampaign = {
        id: data.campaigns.length + 1,
        artist_name: artist_name || 'New Artist',
        campaign_name: campaign_name || 'New Campaign',
        tasks: tasks ? tasks.split(',') : ['facebook', 'instagram', 'tiktok'],
        active: false,
        budget: budget || 100,
        priority_weight: priority_weight || 5,
        duration_days: duration_days || 7,
        reward_per_action: reward_per_action || 2,
        created_at: new Date().toISOString()
    };
    
    data.campaigns.push(newCampaign);
    writeData(data);
    res.json({ success: true, campaign: newCampaign });
});

// Update campaign
app.put('/api/campaigns/:id', (req, res) => {
    const { id } = req.params;
    const updates = req.body;
    const data = readData();
    
    const campaign = data.campaigns.find(c => c.id == id);
    if (campaign) {
        Object.assign(campaign, updates);
        if (updates.tasks) campaign.tasks = updates.tasks.split(',');
        writeData(data);
        res.json({ success: true, campaign });
    } else {
        res.status(404).json({ error: 'Campaign not found' });
    }
});

// Delete campaign
app.delete('/api/campaigns/:id', (req, res) => {
    const { id } = req.params;
    const data = readData();
    data.campaigns = data.campaigns.filter(c => c.id != id);
    writeData(data);
    res.json({ success: true });
});

// Get active campaign (with highest priority)
app.get('/api/active-campaign', (req, res) => {
    const data = readData();
    const active = data.campaigns.filter(c => c.active === true);
    const sorted = active.sort((a, b) => b.priority_weight - a.priority_weight);
    const campaign = sorted[0] || data.campaigns[0];
    res.json(campaign);
});

// Generate referral link
app.get('/api/referral/:userId', (req, res) => {
    const { userId } = req.params;
    const PORT = process.env.PORT || 5000;
    res.json({ referral_link: `http://localhost:${PORT}?ref=${userId}` });
});

// Health check
app.get('/api/health', (req, res) => {
    res.json({ status: 'online', version: '2.0', timestamp: new Date().toISOString() });
});

// ============================================
// ADMIN DASHBOARD
// ============================================
app.get('/admin', (req, res) => {
    res.send(`
        <!DOCTYPE html>
        <html>
        <head>
            <title>GreenRoot 2.0 Admin</title>
            <meta name="viewport" content="width=device-width, initial-scale=1">
            <style>
                *{margin:0;padding:0;box-sizing:border-box}
                body{background:#0a0a0f;color:#fff;font-family:system-ui;padding:20px}
                .container{max-width:1400px;margin:0 auto}
                h1{background:linear-gradient(135deg,#00ff88,#00c3ff);-webkit-background-clip:text;background-clip:text;color:transparent;margin-bottom:20px}
                .stats-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:20px;margin-bottom:30px}
                .stat-card{background:rgba(255,255,255,0.05);border-radius:20px;padding:20px;border:1px solid rgba(0,255,136,0.2)}
                .stat-number{font-size:32px;font-weight:bold;color:#00ff88}
                .stat-label{font-size:12px;opacity:0.7;margin-top:5px}
                table{width:100%;border-collapse:collapse;background:rgba(255,255,255,0.03);border-radius:16px;overflow:hidden}
                th,td{padding:12px;text-align:left;border-bottom:1px solid rgba(255,255,255,0.1)}
                th{color:#00ff88}
                .refresh-btn{background:#00ff88;border:none;padding:10px 20px;border-radius:30px;cursor:pointer;font-weight:bold;margin-bottom:20px}
                .badge{display:inline-block;padding:4px 12px;border-radius:20px;font-size:11px;background:#00ff88;color:#000}
            </style>
        </head>
        <body>
            <div class="container">
                <h1>🌿 GreenRoot 2.0 — Attention OS</h1>
                <button class="refresh-btn" onclick="loadAll()">⟳ Refresh</button>
                <div class="stats-grid" id="stats"></div>
                <h2>📊 Top Users (Leaderboard)</h2>
                <table id="leaderboard">
                    <thead><tr><th>User</th><th>Points</th><th>Level</th><th>Streak</th><th>Referrals</th></tr></thead>
                    <tbody></tbody>
                </table>
                <h2 style="margin-top:30px">🎯 Active Campaigns</h2>
                <table id="campaigns">
                    <thead><tr><th>Artist</th><th>Campaign</th><th>Budget</th><th>Priority</th><th>Status</th></tr></thead>
                    <tbody></tbody>
                </table>
            </div>
            <script>
                async function loadAll() {
                    const statsRes = await fetch('/api/stats/1');
                    const stats = await statsRes.json();
                    document.getElementById('stats').innerHTML = \`
                        <div class="stat-card"><div class="stat-number">\${stats.unique_visitors}</div><div class="stat-label">Unique Visitors</div></div>
                        <div class="stat-card"><div class="stat-number">\${stats.completions}</div><div class="stat-label">Unlocks</div></div>
                        <div class="stat-card"><div class="stat-number">\${stats.total_actions}</div><div class="stat-label">Total Actions</div></div>
                        <div class="stat-card"><div class="stat-number">\${stats.completion_rate}%</div><div class="stat-label">Completion Rate</div></div>
                        <div class="stat-card"><div class="stat-number">\${stats.total_points}</div><div class="stat-label">Points Awarded</div></div>
                        <div class="stat-card"><div class="stat-number">\${stats.total_referrals}</div><div class="stat-label">Referrals</div></div>
                        <div class="stat-card"><div class="stat-number">\${stats.viral_coefficient}</div><div class="stat-label">K-Factor</div></div>
                    \`;
                    
                    const leaderRes = await fetch('/api/leaderboard');
                    const leaders = await leaderRes.json();
                    document.querySelector('#leaderboard tbody').innerHTML = leaders.map(l => \`
                        <tr><td>\${l.id}</td><td>\${l.points}</td><td><span class="badge">\${l.level}</span></td><td>🔥 \${l.streak}</td><td>👥 \${l.referrals}</td></tr>
                    \`).join('');
                    
                    const campaignsRes = await fetch('/api/campaigns');
                    const campaigns = await campaignsRes.json();
                    document.querySelector('#campaigns tbody').innerHTML = campaigns.map(c => \`
                        <tr><td>\${c.artist_name}</td><td>\${c.campaign_name}</td><td>$\${c.budget}</td><td>\${c.priority_weight}</td><td>\${c.active ? '✅ Active' : '⏸ Inactive'}</td></tr>
                    \`).join('');
                }
                loadAll();
                setInterval(loadAll, 15000);
            </script>
        </body>
        </html>
    `);
});

// Campaign management dashboard
app.get('/admin.html', (req, res) => {
    res.send(`
        <!DOCTYPE html>
        <html>
        <head>
            <title>Campaign Manager | GreenRoot 2.0</title>
            <style>
                *{margin:0;padding:0;box-sizing:border-box}
                body{background:#0a0a0f;color:#fff;font-family:system-ui;padding:20px}
                .container{max-width:1200px;margin:0 auto}
                h1{background:linear-gradient(135deg,#00ff88,#00c3ff);-webkit-background-clip:text;background-clip:text;color:transparent;margin-bottom:20px}
                .campaign-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(350px,1fr));gap:20px;margin:30px 0}
                .campaign-card{background:rgba(255,255,255,0.05);border-radius:20px;padding:20px;border:1px solid rgba(0,255,136,0.2)}
                .campaign-card h3{color:#00ff88;margin-bottom:10px}
                button{background:#00ff88;border:none;padding:10px 20px;border-radius:30px;cursor:pointer;font-weight:bold;margin:5px}
                .delete-btn{background:#ff4444;color:#fff}
                .edit-btn{background:#00c3ff;color:#fff}
                input,select{width:100%;padding:12px;margin:10px 0;background:rgba(255,255,255,0.1);border:1px solid #333;border-radius:10px;color:#fff}
                .modal{display:none;position:fixed;top:0;left:0;width:100%;height:100%;background:rgba(0,0,0,0.8);justify-content:center;align-items:center}
                .modal-content{background:#1a1a2e;padding:30px;border-radius:20px;max-width:500px;width:90%}
                .add-btn{background:#00ff88;margin-bottom:20px}
            </style>
        </head>
        <body>
            <div class="container">
                <h1>🌿 Campaign Manager 2.0</h1>
                <button class="add-btn" onclick="openModal()">+ New Campaign</button>
                <div id="campaignsGrid" class="campaign-grid"></div>
            </div>
            <div id="modal" class="modal">
                <div class="modal-content">
                    <h2 id="modalTitle">New Campaign</h2>
                    <input type="hidden" id="campaignId">
                    <input type="text" id="artistName" placeholder="Artist Name">
                    <input type="text" id="campaignName" placeholder="Campaign Name">
                    <input type="text" id="tasks" placeholder="Tasks (comma: facebook,instagram,tiktok)">
                    <input type="number" id="budget" placeholder="Budget ($)">
                    <input type="number" id="priorityWeight" placeholder="Priority Weight (1-10)">
                    <input type="number" id="durationDays" placeholder="Duration (days)">
                    <input type="number" id="rewardPerAction" placeholder="Reward per Action (points)">
                    <div style="margin:15px 0">
                        <label><input type="checkbox" id="active"> Active Campaign</label>
                    </div>
                    <button onclick="saveCampaign()">Save Campaign</button>
                    <button onclick="closeModal()" style="background:#666">Cancel</button>
                </div>
            </div>
            <script>
                const API_URL = '';
                async function loadCampaigns() {
                    const res = await fetch(API_URL + '/api/campaigns');
                    const campaigns = await res.json();
                    const grid = document.getElementById('campaignsGrid');
                    grid.innerHTML = campaigns.map(c => \`
                        <div class="campaign-card">
                            <h3>🎤 \${c.artist_name}</h3>
                            <p><strong>Campaign:</strong> \${c.campaign_name}</p>
                            <p><strong>Tasks:</strong> \${c.tasks.join(', ')}</p>
                            <p><strong>Budget:</strong> $\${c.budget}</p>
                            <p><strong>Priority:</strong> \${c.priority_weight} | <strong>Duration:</strong> \${c.duration_days} days</p>
                            <p><strong>Reward:</strong> \${c.reward_per_action} pts/action</p>
                            <p><strong>Status:</strong> \${c.active ? '✅ Active' : '⏸ Inactive'}</p>
                            <div style="margin-top:15px">
                                <button class="edit-btn" onclick="editCampaign(\${c.id})">✏️ Edit</button>
                                <button class="delete-btn" onclick="deleteCampaign(\${c.id})">🗑️ Delete</button>
                            </div>
                        </div>
                    \`).join('');
                }
                function openModal(campaign) {
                    document.getElementById('modal').style.display = 'flex';
                    if (campaign) {
                        document.getElementById('modalTitle').innerText = 'Edit Campaign';
                        document.getElementById('campaignId').value = campaign.id;
                        document.getElementById('artistName').value = campaign.artist_name;
                        document.getElementById('campaignName').value = campaign.campaign_name;
                        document.getElementById('tasks').value = campaign.tasks.join(',');
                        document.getElementById('budget').value = campaign.budget;
                        document.getElementById('priorityWeight').value = campaign.priority_weight;
                        document.getElementById('durationDays').value = campaign.duration_days;
                        document.getElementById('rewardPerAction').value = campaign.reward_per_action;
                        document.getElementById('active').checked = campaign.active;
                    } else {
                        document.getElementById('modalTitle').innerText = 'New Campaign';
                        document.getElementById('campaignId').value = '';
                        document.getElementById('artistName').value = '';
                        document.getElementById('campaignName').value = '';
                        document.getElementById('tasks').value = '';
                        document.getElementById('budget').value = 100;
                        document.getElementById('priorityWeight').value = 5;
                        document.getElementById('durationDays').value = 7;
                        document.getElementById('rewardPerAction').value = 2;
                        document.getElementById('active').checked = false;
                    }
                }
                function closeModal() { document.getElementById('modal').style.display = 'none'; }
                async function saveCampaign() {
                    const id = document.getElementById('campaignId').value;
                    const data = {
                        artist_name: document.getElementById('artistName').value,
                        campaign_name: document.getElementById('campaignName').value,
                        tasks: document.getElementById('tasks').value,
                        budget: parseInt(document.getElementById('budget').value),
                        priority_weight: parseInt(document.getElementById('priorityWeight').value),
                        duration_days: parseInt(document.getElementById('durationDays').value),
                        reward_per_action: parseInt(document.getElementById('rewardPerAction').value),
                        active: document.getElementById('active').checked
                    };
                    const url = id ? API_URL + '/api/campaigns/' + id : API_URL + '/api/campaigns';
                    const method = id ? 'PUT' : 'POST';
                    await fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) });
                    closeModal();
                    loadCampaigns();
                }
                async function editCampaign(id) {
                    const res = await fetch(API_URL + '/api/campaigns/' + id);
                    const campaign = await res.json();
                    openModal(campaign);
                }
                async function deleteCampaign(id) {
                    if (confirm('Delete this campaign?')) {
                        await fetch(API_URL + '/api/campaigns/' + id, { method: 'DELETE' });
                        loadCampaigns();
                    }
                }
                loadCampaigns();
            </script>
        </body>
        </html>
    `);
});

// Serve frontend portal
app.get('/', (req, res) => {
    res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

// ============================================
// START SERVER (FIXED PORT HANDLING)
// ============================================
const PORT = process.env.PORT || 5000;
app.listen(PORT, '0.0.0.0', () => {
    console.log('\n🌿 GREENROOT 2.0 — ATTENTION OS');
    console.log('='.repeat(50));
    console.log(`📡 API: http://localhost:${PORT}`);
    console.log(`👑 Admin: http://localhost:${PORT}/admin`);
    console.log(`🎯 Campaign Manager: http://localhost:${PORT}/admin.html`);
    console.log(`🎵 Portal: http://localhost:${PORT}`);
    console.log('='.repeat(50));
    console.log('\n✨ NEW FEATURES:');
    console.log('• Points system & leveling');
    console.log('• Streak tracking');
    console.log('• Referral system');
    console.log('• Weighted engagement values');
    console.log('• Campaign bidding & priority');
    console.log('• Viral coefficient (K-factor)');
    console.log('='.repeat(50));
});
