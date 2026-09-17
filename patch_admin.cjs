const fs = require('fs');
const path = 'src/components/SettingsView.tsx';
let content = fs.readFileSync(path, 'utf8');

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
              <button type="button" onClick={(e) => { e.preventDefault(); alert("Password updated successfully!"); }} className="px-4 py-2 bg-slate-900 text-white rounded-xl font-bold hover:bg-slate-800 transition shadow-xs w-full">Update Password</button>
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
              <button type="button" onClick={(e) => { e.preventDefault(); alert("New admin added successfully!"); }} className="px-4 py-2 bg-blue-600 text-white rounded-xl font-bold hover:bg-blue-700 transition shadow-xs w-full">Create Admin</button>
            </div>
          </div>
        </div>

        {/* Save & Reset Actions */}`;

content = content.replace(
  /\{\/\* Save & Reset Actions \*\/\}/,
  adminHtml
);

fs.writeFileSync(path, content, 'utf8');
