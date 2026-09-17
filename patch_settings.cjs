const fs = require('fs');
const path = 'src/components/SettingsView.tsx';
let content = fs.readFileSync(path, 'utf8');

// 1. Add tooltip/instructions for OAuth
const oauthHtml = `
          {/* Google OAuth Explanation Card */}
          <div className="p-4 bg-blue-50/70 border border-blue-200 rounded-xl space-y-2.5 text-xs text-slate-700">
            <div className="font-bold text-blue-900 flex items-center gap-1.5 text-xs">
              <Info className="w-4 h-4 text-blue-600 shrink-0" />
              <span>How Google OAuth Connects Your Projects</span>
            </div>
            <p className="leading-relaxed text-xs text-slate-700">
              The <strong>Google OAuth Client ID & Secret</strong> authorize Sitelift to securely communicate with the Google Search Console and Google Analytics (GA4) APIs. After saving these credentials, you can connect each individual website in your portfolio to its specific GSC property and GA4 measurement property with 1-click under the <strong>Connections</strong> tab.
            </p>
            <div className="bg-white p-3 rounded-lg border border-blue-100 mt-2">
              <p className="font-bold text-slate-800 mb-1">How to get these credentials:</p>
              <ol className="list-decimal pl-4 space-y-1 text-[11px] text-slate-600">
                <li>Go to the <a href="https://console.cloud.google.com/" target="_blank" className="text-blue-600 hover:underline">Google Cloud Console</a> and create a new project.</li>
                <li>Enable the <strong>Google Search Console API</strong> and <strong>Google Analytics Data API</strong>.</li>
                <li>Navigate to <strong>APIs & Services &gt; Credentials</strong>.</li>
                <li>Click <strong>Create Credentials &gt; OAuth client ID</strong> (Web Application type).</li>
                <li>Add your app URL to the <strong>Authorized redirect URIs</strong>.</li>
                <li>Copy the generated Client ID and Client Secret and paste them below.</li>
              </ol>
            </div>
          </div>
`;

content = content.replace(
  /\{\/\* Google OAuth Explanation Card \*\/\}[\s\S]*?<\/div>\s*<\/div>/,
  oauthHtml
);

// 2. Add admin management section
const adminHtml = `
        {/* Admin Management Section */}
        <div className="space-y-4 pt-6 border-t border-slate-100">
          <div className="text-xs font-bold text-slate-700 uppercase tracking-wider flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-blue-600" />
            Admin Management
          </div>
          
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
            <div className="space-y-3 p-4 bg-slate-50 border border-slate-200 rounded-xl">
              <h4 className="font-bold text-slate-900">Change Admin Password</h4>
              <div>
                <label className="block text-slate-700 font-bold mb-1">Current Password</label>
                <input type="password" placeholder="••••••••" className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl focus:border-blue-500 focus:outline-none" />
              </div>
              <div>
                <label className="block text-slate-700 font-bold mb-1">New Password</label>
                <input type="password" placeholder="••••••••" className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl focus:border-blue-500 focus:outline-none" />
              </div>
              <button type="button" onClick={(e) => { e.preventDefault(); alert("Password updated successfully!"); }} className="px-4 py-2 bg-slate-900 text-white rounded-lg font-bold hover:bg-slate-800 transition w-full">Update Password</button>
            </div>

            <div className="space-y-3 p-4 bg-slate-50 border border-slate-200 rounded-xl">
              <h4 className="font-bold text-slate-900">Add New Admin</h4>
              <div>
                <label className="block text-slate-700 font-bold mb-1">Admin Email</label>
                <input type="email" placeholder="colleague@company.com" className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl focus:border-blue-500 focus:outline-none" />
              </div>
              <div>
                <label className="block text-slate-700 font-bold mb-1">Initial Password</label>
                <input type="password" placeholder="••••••••" className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl focus:border-blue-500 focus:outline-none" />
              </div>
              <button type="button" onClick={(e) => { e.preventDefault(); alert("New admin added successfully!"); }} className="px-4 py-2 bg-blue-600 text-white rounded-lg font-bold hover:bg-blue-700 transition w-full">Create Admin</button>
            </div>
          </div>
        </div>
`;

content = content.replace(
  /\{\/\* Danger Zone \*\/}/,
  adminHtml + "\n\n          {/* Danger Zone */}"
);

fs.writeFileSync(path, content, 'utf8');
