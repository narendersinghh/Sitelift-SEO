import React, { useState, useMemo, useEffect } from 'react';
import {
  Users,
  UserPlus,
  Search,
  Filter,
  Shield,
  Edit2,
  Trash2,
  CheckCircle2,
  AlertTriangle,
  Clock,
  Globe,
  Mail,
  X,
  Check,
  RefreshCw,
  Power,
  FolderKanban,
} from 'lucide-react';
import { UserAccount, UserRole, UserStatus, Website } from '../types';
import { ACCESS_LEVELS, PERMISSIONS, Permission, isFullAdmin, levelOf, levelLabel, permsOf } from '../services/permissions';
import { storage } from '../services/storage';
import { th, td } from './ui/metrics';
import { Modal } from './ui/Modal';

interface UsersViewProps {
  onRefresh?: () => void;
}

/** Users page. The Activity and Error logs moved to Logs; old `#/users/activity` and `#/users/errors` links redirect there. */
export const UsersView: React.FC<UsersViewProps> = ({ onRefresh }) => {
  useEffect(() => {
    const sub = (window.location.hash.replace(/^#\/?/, '').split('?')[0] || '').toLowerCase().split('/')[1];
    if (sub === 'activity' || sub === 'errors') window.location.replace('#/logs/' + sub);
  }, []);
  return <UsersManagement onRefresh={onRefresh} />;
};

const UsersManagement: React.FC<UsersViewProps> = ({ onRefresh }) => {
  const admin = isFullAdmin();
  const [users, setUsers] = useState<UserAccount[]>(() => storage.getUsers());
  const [websites, setWebsites] = useState<Website[]>(() => storage.getWebsites());
  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [projectFilter, setProjectFilter] = useState<string>('all');

  // Modal State
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingUserId, setEditingUserId] = useState<string | null>(null);
  const [deleteConfirmUser, setDeleteConfirmUser] = useState<UserAccount | null>(null);
  const [notification, setNotification] = useState<{ message: string; type: 'success' | 'error' } | null>(null);

  // Form State
  const [formData, setFormData] = useState({
    name: '',
    email: '',
    title: '',
    status: 'active' as UserStatus,
    scopeType: 'all' as 'all' | 'custom', // 'all' projects by default
    selectedProjectIds: [] as string[],
    password: '',
    role: 'admin' as UserRole,
    permissions: [] as Permission[]
  });
  const [isSaving, setIsSaving] = useState(false);
  const [formErrors, setFormErrors] = useState<Record<string, string>>({});

  const showToast = (message: string, type: 'success' | 'error' = 'success') => {
    setNotification({ message, type });
    setTimeout(() => setNotification(null), 3000);
  };

  const refreshList = () => {
    const list = storage.getUsers();
    setUsers(list);
    setWebsites(storage.getWebsites());
    if (onRefresh) onRefresh();
  };

  // Filtered Users
  const filteredUsers = useMemo(() => {
    return users.filter(user => {
      const matchSearch =
        user.name.toLowerCase().includes(searchTerm.toLowerCase()) ||
        user.email.toLowerCase().includes(searchTerm.toLowerCase()) ||
        (user.title && user.title.toLowerCase().includes(searchTerm.toLowerCase()));

      const matchStatus = statusFilter === 'all' || user.status === statusFilter;

      const matchProject =
        projectFilter === 'all' ||
        user.assignedWebsiteIds.includes('all') ||
        user.assignedWebsiteIds.includes(projectFilter);

      return matchSearch && matchStatus && matchProject;
    });
  }, [users, searchTerm, statusFilter, projectFilter]);

  // Statistics
  const stats = useMemo(() => {
    const total = users.length;
    const active = users.filter(u => u.status === 'active').length;
    const inactive = users.filter(u => u.status === 'inactive').length;
    const allProjectsAccess = users.filter(u => u.assignedWebsiteIds.includes('all')).length;

    return { total, active, inactive, allProjectsAccess };
  }, [users]);

  // Open Create Modal - All Projects selected by default
  const handleOpenCreateModal = () => {
    setEditingUserId(null);
    setFormData({
      name: '',
      email: '',
      title: '',
      status: 'active',
      scopeType: 'all', // all projects by default
      selectedProjectIds: websites.map(w => w.id),
      password: '',
      role: 'editor',
      permissions: ['reports', 'keywords', 'sync']
    });
    setFormErrors({});
    setIsModalOpen(true);
  };

  // Open Edit Modal
  const handleOpenEditModal = (user: UserAccount) => {
    setEditingUserId(user.id);
    const hasAll = user.assignedWebsiteIds.includes('all');
    setFormData({
      name: user.name,
      email: user.email,
      title: user.title || '',
      status: user.status,
      scopeType: hasAll ? 'all' : 'custom',
      selectedProjectIds: hasAll ? websites.map(w => w.id) : [...user.assignedWebsiteIds],
      password: '',
      role: levelOf(user),
      permissions: permsOf(user)
    });
    setFormErrors({});
    setIsModalOpen(true);
  };

  // Quick Toggle Active/Inactive
  const handleToggleStatus = async (user: UserAccount) => {
    const nextStatus: UserStatus = user.status === 'active' ? 'inactive' : 'active';
    try {
      await storage.updateUser(user.id, { status: nextStatus });
      showToast(`${user.name} is now ${nextStatus}`);
      refreshList();
    } catch (e: any) {
      showToast(e?.message || 'Could not update user.', 'error');
    }
  };

  // Toggle specific project in custom mode
  const handleToggleProjectCheckbox = (siteId: string) => {
    let updated = [...formData.selectedProjectIds];
    if (updated.includes(siteId)) {
      updated = updated.filter(id => id !== siteId);
    } else {
      updated.push(siteId);
    }
    setFormData({ ...formData, selectedProjectIds: updated });
  };

  // Submit Create or Edit Form
  const handleSaveUser = async (e: React.FormEvent) => {
    e.preventDefault();
    const errors: Record<string, string> = {};

    if (!formData.name.trim()) errors.name = 'Full name is required';
    if (!formData.email.trim()) {
      errors.email = 'Email address is required';
    } else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(formData.email.trim())) {
      errors.email = 'Please enter a valid email address';
    }

    // Check duplicate email
    const existing = users.find(
      u => u.email.toLowerCase() === formData.email.trim().toLowerCase() && u.id !== editingUserId
    );
    if (existing) {
      errors.email = 'A user with this email already exists';
    }

    if (!editingUserId && formData.password.length < 8) {
      errors.password = 'Set a password of at least 8 characters';
    } else if (editingUserId && formData.password && formData.password.length < 8) {
      errors.password = 'New password must be at least 8 characters';
    }

    if (formData.scopeType === 'custom' && formData.selectedProjectIds.length === 0) {
      errors.projects = 'Please select at least 1 project, or choose "All Projects".';
    }

    if (Object.keys(errors).length > 0) {
      setFormErrors(errors);
      return;
    }

    const assignedWebsiteIds = formData.scopeType === 'all' ? ['all'] : formData.selectedProjectIds;

    setIsSaving(true);
    try {
      const payload = {
        name: formData.name.trim(),
        email: formData.email.trim(),
        title: formData.title.trim(),
        status: formData.status,
        assignedWebsiteIds,
        role: formData.role,
        permissions: formData.role === 'custom' ? formData.permissions : [],
        ...(formData.password ? { password: formData.password } : {})
      };
      if (editingUserId) {
        await storage.updateUser(editingUserId, payload);
        showToast(`${formData.name} updated successfully.`);
      } else {
        await storage.addUser({ ...payload, password: formData.password });
        showToast(`${formData.name} can now sign in with ${formData.email.trim()}.`);
      }
    } catch (err: any) {
      setFormErrors({ form: err?.message || 'Could not save user.' });
      setIsSaving(false);
      return;
    }
    setIsSaving(false);
    setIsModalOpen(false);
    refreshList();
  };

  // Confirm Delete
  const handleConfirmDelete = async () => {
    if (!deleteConfirmUser) return;

    if (users.length <= 1) {
      showToast('Cannot delete the only remaining user account.', 'error');
      setDeleteConfirmUser(null);
      return;
    }

    try {
      await storage.deleteUser(deleteConfirmUser.id);
      showToast(`Account for ${deleteConfirmUser.name} deleted.`);
    } catch (e: any) {
      showToast(e?.message || 'Could not delete user.', 'error');
    }
    setDeleteConfirmUser(null);
    refreshList();
  };

  return (
    <div className="space-y-6 animate-in fade-in duration-150">
      
      {/* Toast notification */}
      {notification && (
        <div
          className={`p-4 rounded-xl border flex items-center justify-between text-xs font-semibold shadow-xs animate-in slide-in-from-top duration-150 ${
            notification.type === 'success'
              ? 'bg-emerald-50 text-emerald-900 border-emerald-200'
              : 'bg-rose-50 text-rose-900 border-rose-200'
          }`}
        >
          <div className="flex items-center gap-2">
            {notification.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 text-emerald-600" />
            ) : (
              <AlertTriangle className="w-4 h-4 text-rose-600" />
            )}
            <span>{notification.message}</span>
          </div>
          <button onClick={() => setNotification(null)} className="text-slate-400 hover:text-slate-600">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Top Banner & Header */}
      <div className="bg-white p-6 rounded-2xl border border-slate-200 shadow-xs space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <div className="p-2.5 bg-blue-600 rounded-xl text-white shadow-xs mt-0.5">
              <Users className="w-6 h-6" />
            </div>
            <div>
              <h1 className="text-xl font-bold text-slate-900 tracking-tight flex items-center gap-2">
                <span>Users</span>
                <span className="inline-flex items-center whitespace-nowrap shrink-0 px-2.5 py-0.5 rounded-full text-xs font-bold bg-blue-100 text-blue-800 border border-blue-200">
                  {users.length} {users.length === 1 ? 'User' : 'Users'}
                </span>
              </h1>
              <p className="text-xs text-slate-500 mt-1 max-w-2xl leading-relaxed">
                Add users, choose their access level (what they may change) and which projects they can see.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 flex-wrap sm:shrink-0">
            {admin && <button
              onClick={handleOpenCreateModal}
              className="px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white font-bold rounded-xl text-xs flex items-center gap-1.5 shadow-xs transition-all"
            >
              <UserPlus className="w-4 h-4" />
              <span>Add user</span>
            </button>}
          </div>
        </div>

        {/* Summary Stats Strip */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-3 border-t border-slate-100">
          <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-xl">
            <span className="text-[12px] font-bold text-slate-500 uppercase tracking-wider block">Total Users</span>
            <div className="text-xl font-bold text-slate-900 mt-0.5">{stats.total}</div>
          </div>
          <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-xl">
            <span className="text-[12px] font-bold text-slate-500 uppercase tracking-wider block">Active</span>
            <div className="text-xl font-bold text-emerald-700 mt-0.5">{stats.active}</div>
          </div>
          <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-xl">
            <span className="text-[12px] font-bold text-slate-500 uppercase tracking-wider block">Inactive</span>
            <div className="text-xl font-bold text-slate-600 mt-0.5">{stats.inactive}</div>
          </div>
          <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-xl">
            <span className="text-[12px] font-bold text-slate-500 uppercase tracking-wider block">All Projects Access</span>
            <div className="text-xl font-bold text-blue-700 mt-0.5">{stats.allProjectsAccess}</div>
          </div>
        </div>
      </div>

      {/* Filter and Search Bar */}
      <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-xs flex flex-col md:flex-row items-center justify-between gap-3">
        <div className="relative w-full md:w-80">
          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            placeholder="Search by name, email, or title..."
            value={searchTerm}
            onChange={e => setSearchTerm(e.target.value)}
            className="w-full pl-9 pr-3.5 py-2 bg-slate-50 border border-slate-300 rounded-xl text-xs text-slate-900 focus:bg-white focus:border-blue-500 focus:outline-none"
          />
          {searchTerm && (
            <button
              onClick={() => setSearchTerm('')}
              className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        <div className="flex items-center gap-2.5 w-full md:w-auto flex-wrap justify-end">
          {/* Status Filter */}
          <div className="flex items-center gap-1.5 bg-slate-50 border border-slate-300 rounded-xl px-2.5 py-1.5 text-xs text-slate-700">
            <Filter className="w-3.5 h-3.5 text-slate-400" />
            <select
              value={statusFilter}
              onChange={e => setStatusFilter(e.target.value)}
              className="bg-transparent text-xs font-semibold text-slate-800 focus:outline-none cursor-pointer"
            >
              <option value="all">All Statuses</option>
              <option value="active">Active</option>
              <option value="inactive">Inactive</option>
            </select>
          </div>

          {/* Project Filter */}
          <div className="bg-slate-50 border border-slate-300 rounded-xl px-2.5 py-1.5 text-xs text-slate-700">
            <select
              value={projectFilter}
              onChange={e => setProjectFilter(e.target.value)}
              className="bg-transparent text-xs font-semibold text-slate-800 focus:outline-none cursor-pointer max-w-[160px] truncate"
            >
              <option value="all">All Projects</option>
              {websites.map(site => (
                <option key={site.id} value={site.id}>
                  {site.name}
                </option>
              ))}
            </select>
          </div>

          <button
            onClick={refreshList}
            className="p-2 bg-slate-100 hover:bg-slate-200 border border-slate-300 rounded-xl text-slate-700 transition"
            title="Refresh List"
          >
            <RefreshCw className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Users Table */}
      <div className="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200">
                <th className={th}>User</th>
                <th className={`${th} hidden md:table-cell`}>Project access</th>
                <th className={`${th} hidden sm:table-cell`}>Status</th>
                <th className={`${th} text-right`}><span className="sr-only">Actions</span></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredUsers.length === 0 ? (
                <tr>
                  <td colSpan={4} className="py-12 text-center text-slate-500">
                    <div className="flex flex-col items-center justify-center space-y-2">
                      <Users className="w-8 h-8 text-slate-300" />
                      <p className="font-semibold text-slate-700">No admins found</p>
                      <p className="text-xs text-slate-400 max-w-sm">No administrator accounts match your current filters.</p>
                    </div>
                  </td>
                </tr>
              ) : (
                filteredUsers.map(user => {
                  const isAllProjects = user.assignedWebsiteIds.includes('all');
                  const assignedWebsites = isAllProjects ? websites : websites.filter(w => user.assignedWebsiteIds.includes(w.id));
                  const scopeLabel = isAllProjects ? `All projects (${websites.length})` : `${assignedWebsites.length} ${assignedWebsites.length === 1 ? 'project' : 'projects'}`;
                  const active = user.status === 'active';
                  const isMe = user.id === storage.getAuthUser()?.id;
                  const lastLogin = user.lastLoginAt ? new Date(user.lastLoginAt).toLocaleDateString() : 'Never signed in';
                  return (
                    <tr key={user.id} className="hover:bg-slate-50/70 transition-colors">
                      <td className={`${td} max-w-0 w-full`}>
                        <div className="flex items-center gap-3 min-w-0">
                          <div className="w-9 h-9 rounded-xl bg-slate-900 text-white font-bold flex items-center justify-center shrink-0 uppercase text-xs">
                            {user.name.split(' ').map(n => n[0]).join('').substring(0, 2)}
                          </div>
                          <div className="min-w-0">
                            <div className="font-bold text-slate-900 truncate flex items-center gap-1.5">
                              <span className="truncate">{user.name}</span>
                              <span className={`whitespace-nowrap shrink-0 text-[11px] px-1.5 py-0.5 rounded-full font-bold border ${levelOf(user) === 'admin' ? 'bg-[#101ec5]/10 text-[#101ec5] border-[#101ec5]/20' : levelOf(user) === 'viewer' ? 'bg-slate-100 text-slate-600 border-slate-200' : 'bg-amber-50 text-amber-800 border-amber-200'}`} title={levelOf(user) === 'custom' ? 'Can change: ' + (permsOf(user).join(', ') || 'nothing (view only)') : ACCESS_LEVELS.find(l => l.id === levelOf(user))?.desc}>{levelLabel(user)}</span>
                              <span className={`sm:hidden w-1.5 h-1.5 rounded-full shrink-0 ${active ? 'bg-emerald-500' : 'bg-slate-400'}`} title={active ? 'Active' : 'Inactive'} />
                            </div>
                            <div className="text-slate-500 text-[12px] truncate" title={user.email}>{user.email}{user.title ? ` · ${user.title}` : ''}</div>
                            <div className="md:hidden text-[11px] text-slate-400 truncate">{scopeLabel}</div>
                          </div>
                        </div>
                      </td>
                      <td className={`${td} hidden md:table-cell whitespace-nowrap`}>
                        <div className="inline-flex items-center gap-1.5 font-semibold text-slate-800" title={isAllProjects ? 'Access to every project, including new ones' : assignedWebsites.map(s => s.name).join(', ')}>
                          {isAllProjects ? <Globe className="w-3.5 h-3.5 text-[#101ec5]" /> : <FolderKanban className="w-3.5 h-3.5 text-slate-500" />}
                          <span>{scopeLabel}</span>
                        </div>
                        {!isAllProjects && assignedWebsites.length > 0 && (
                          <div className="text-[11px] text-slate-400 truncate max-w-[200px]">{assignedWebsites.map(s => s.name).join(', ')}</div>
                        )}
                      </td>
                      <td className={`${td} hidden sm:table-cell whitespace-nowrap`}>
                        <span className={`inline-flex items-center gap-1.5 font-bold ${active ? 'text-emerald-700' : 'text-slate-500'}`}>
                          <span className={`w-1.5 h-1.5 rounded-full ${active ? 'bg-emerald-500' : 'bg-slate-400'}`} />
                          {active ? 'Active' : 'Inactive'}
                        </span>
                        <div className="text-[11px] text-slate-400 mt-0.5">{user.lastLoginAt ? `Last login ${lastLogin}` : lastLogin}</div>
                      </td>
                      <td className={`${td} text-right whitespace-nowrap`}>
                        <div className="flex items-center justify-end gap-0.5">
                          {!admin && isMe && (
                            <button onClick={() => handleOpenEditModal(user)} className="p-1.5 hover:bg-slate-100 rounded-lg transition" title="Edit my profile" aria-label="Edit my profile">
                              <Edit2 className="w-4 h-4 text-[#101ec5]" />
                            </button>
                          )}
                          {admin && <>
                          <button onClick={() => handleToggleStatus(user)} disabled={isMe && active} className="p-1.5 rounded-lg hover:bg-slate-100 transition disabled:opacity-25 disabled:hover:bg-transparent" title={isMe && active ? 'You cannot deactivate your own account' : active ? 'Deactivate user' : 'Activate user'} aria-label={active ? `Deactivate ${user.name}` : `Activate ${user.name}`}>
                            <Power className={`w-4 h-4 ${active ? 'text-emerald-600' : 'text-slate-400'}`} />
                          </button>
                          <button onClick={() => handleOpenEditModal(user)} className="p-1.5 hover:bg-slate-100 rounded-lg transition" title="Edit user" aria-label={`Edit ${user.name}`}>
                            <Edit2 className="w-4 h-4 text-[#101ec5]" />
                          </button>
                          <button onClick={() => setDeleteConfirmUser(user)} disabled={users.length <= 1 || isMe} className="p-1.5 hover:bg-rose-50 rounded-lg transition disabled:opacity-25 disabled:hover:bg-transparent" title={users.length <= 1 ? 'You cannot delete the only user' : isMe ? 'You cannot delete your own account' : 'Delete user'} aria-label={`Delete ${user.name}`}>
                            <Trash2 className="w-4 h-4 text-rose-500" />
                          </button>
                          </>}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* CREATE / EDIT ADMIN MODAL */}
      {isModalOpen && (
        <Modal onClose={() => setIsModalOpen(false)} closeOnBackdrop={false} showCloseButton={false} labelledBy="user-form-title" layout="custom" className="bg-white border border-slate-200 rounded-2xl shadow-2xl max-w-lg">
            
            {/* Modal Header */}
            <div className="p-5 bg-slate-900 text-white flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <div className="p-2 bg-blue-500 rounded-xl text-white shadow-xs">
                  {editingUserId ? <Edit2 className="w-4 h-4" /> : <UserPlus className="w-4 h-4" />}
                </div>
                <div>
                  <h3 id="user-form-title" className="text-base font-bold text-white">
                    {editingUserId ? 'Edit User' : 'Add New User'}
                  </h3>
                  <p className="text-xs text-slate-300">
                    Configure details and assign project access scope
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsModalOpen(false)}
                aria-label="Close"
                title="Close"
                className="p-1.5 text-slate-400 hover:text-white rounded-lg transition"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Modal Body */}
            <form onSubmit={handleSaveUser} className="p-6 space-y-4 flex-1 min-h-0 overflow-y-auto">
              
              {/* Full Name */}
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Full Name <span className="text-rose-500">*</span>
                </label>
                <input
                  type="text"
                  required
                  placeholder="e.g. Alex Morgan"
                  value={formData.name}
                  onChange={e => setFormData({ ...formData, name: e.target.value })}
                  className={`w-full px-3.5 py-2 bg-slate-50 border rounded-xl text-xs text-slate-900 focus:bg-white focus:outline-none ${
                    formErrors.name ? 'border-rose-400' : 'border-slate-300 focus:border-blue-500'
                  }`}
                />
                {formErrors.name && (
                  <p className="text-[12px] text-rose-600 mt-0.5">{formErrors.name}</p>
                )}
              </div>

              {/* Email */}
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Email Address <span className="text-rose-500">*</span>
                </label>
                <input
                  type="email"
                  required
                  placeholder="alex@company.com"
                  value={formData.email}
                  onChange={e => setFormData({ ...formData, email: e.target.value })}
                  className={`w-full px-3.5 py-2 bg-slate-50 border rounded-xl text-xs text-slate-900 focus:bg-white focus:outline-none font-mono ${
                    formErrors.email ? 'border-rose-400' : 'border-slate-300 focus:border-blue-500'
                  }`}
                />
                {formErrors.email && (
                  <p className="text-[12px] text-rose-600 mt-0.5">{formErrors.email}</p>
                )}
              </div>

              <div>
                <label htmlFor="user-password" className="block text-xs font-bold text-slate-700 mb-1">
                  {editingUserId ? 'New password (leave blank to keep current)' : <>Password <span className="text-rose-500">*</span></>}
                </label>
                <input
                  id="user-password"
                  type="password"
                  autoComplete="new-password"
                  placeholder={editingUserId ? '••••••••' : 'At least 8 characters'}
                  value={formData.password}
                  onChange={e => setFormData({ ...formData, password: e.target.value })}
                  className={`w-full px-3.5 py-2 bg-slate-50 border rounded-xl text-xs text-slate-900 focus:bg-white focus:border-blue-500 focus:outline-none ${formErrors.password ? 'border-rose-400' : 'border-slate-300'}`}
                />
                {formErrors.password && <p className="text-[12px] text-rose-600 mt-1 font-semibold">{formErrors.password}</p>}
                {formErrors.form && <p className="text-[12px] text-rose-600 mt-1 font-semibold">{formErrors.form}</p>}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                {/* Title */}
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Designation / Title (Optional)
                  </label>
                  <input
                    type="text"
                    placeholder="e.g. Technical SEO Lead"
                    value={formData.title}
                    onChange={e => setFormData({ ...formData, title: e.target.value })}
                    className="w-full px-3.5 py-2 bg-slate-50 border border-slate-300 rounded-xl text-xs text-slate-900 focus:bg-white focus:border-blue-500 focus:outline-none"
                  />
                </div>

                {/* Status */}
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Status
                  </label>
                  <select
                    value={formData.status}
                    onChange={e => setFormData({ ...formData, status: e.target.value as UserStatus })}
                    className="w-full px-3.5 py-2 bg-slate-50 border border-slate-300 rounded-xl text-xs text-slate-900 focus:bg-white focus:border-blue-500 focus:outline-none font-semibold cursor-pointer"
                  >
                    <option value="active">Active</option>
                    <option value="inactive">Inactive</option>
                  </select>
                </div>
              </div>

              {/* ACCESS LEVEL */}
              <div className="pt-2 border-t border-slate-100">
                <label className="block text-xs font-bold text-slate-800 mb-2">Access level</label>
                {editingUserId === storage.getAuthUser()?.id && (
                  <p className="text-[12px] text-slate-500 mb-2">You cannot lower your own access level. Another administrator can.</p>
                )}
                <div className="grid sm:grid-cols-2 gap-2">
                  {ACCESS_LEVELS.map(l => (
                    <label key={l.id} className={`flex items-start gap-2.5 p-2.5 rounded-xl border cursor-pointer transition ${formData.role === l.id ? 'bg-blue-50/60 border-[#101ec5]/40 ring-1 ring-[#101ec5]/20' : 'bg-slate-50 border-slate-200 hover:bg-slate-100'} ${editingUserId === storage.getAuthUser()?.id && l.id !== 'admin' ? 'opacity-50 pointer-events-none' : ''}`}>
                      <input
                        type="radio"
                        name="accessLevel"
                        checked={formData.role === l.id}
                        onChange={() => setFormData({ ...formData, role: l.id, permissions: l.id === 'custom' ? (formData.role === 'custom' ? formData.permissions : permsOf({ role: formData.role })) : l.perms })}
                        className="mt-0.5 accent-[#101ec5]"
                      />
                      <span className="min-w-0">
                        <span className="block text-xs font-bold text-slate-900">{l.label}</span>
                        <span className="block text-[12px] text-slate-500 leading-snug">{l.desc}</span>
                      </span>
                    </label>
                  ))}
                </div>
                <div className="mt-2.5 rounded-xl border border-slate-200 divide-y divide-slate-100">
                  {PERMISSIONS.map(p => {
                    const on = formData.role === 'custom' ? formData.permissions.includes(p.id) : permsOf({ role: formData.role }).includes(p.id);
                    return (
                      <label key={p.id} className={`flex items-start gap-2.5 px-3 py-2 ${formData.role === 'custom' ? 'cursor-pointer hover:bg-slate-50' : 'cursor-default'}`}>
                        <input
                          type="checkbox"
                          checked={on}
                          disabled={formData.role !== 'custom'}
                          onChange={() => setFormData({ ...formData, permissions: on ? formData.permissions.filter(x => x !== p.id) : [...formData.permissions, p.id] })}
                          className="mt-0.5 accent-[#101ec5] disabled:opacity-60"
                        />
                        <span className="min-w-0">
                          <span className="block text-xs font-semibold text-slate-800">{p.label}</span>
                          <span className="block text-[12px] text-slate-500 leading-snug">{p.desc}</span>
                        </span>
                      </label>
                    );
                  })}
                  <div className="px-3 py-2 text-[12px] text-slate-500 bg-slate-50 rounded-b-xl">
                    {formData.role === 'admin'
                      ? 'Administrators with access to all projects also manage users, app updates, Google credentials and the scheduler.'
                      : formData.role === 'custom'
                        ? 'Tick what this user may change. Everything else is view only.'
                        : 'Choose Custom to pick permissions one by one. Everything not ticked is view only.'}
                  </div>
                </div>
              </div>

              {/* PROJECT SCOPE SECTION */}
              <div className="pt-2 border-t border-slate-100">
                <label className="block text-xs font-bold text-slate-800 mb-2">
                  Project Access Scope
                </label>

                <div className="space-y-2">
                  {/* Option 1: All Projects (Default) */}
                  <label
                    className={`flex items-start gap-3 p-3 rounded-xl border cursor-pointer transition ${
                      formData.scopeType === 'all'
                        ? 'bg-blue-50/50 border-blue-300 ring-1 ring-blue-200'
                        : 'bg-slate-50 border-slate-200 hover:bg-slate-100'
                    }`}
                  >
                    <input
                      type="radio"
                      name="scopeType"
                      checked={formData.scopeType === 'all'}
                      onChange={() => setFormData({ ...formData, scopeType: 'all' })}
                      className="mt-0.5 text-blue-600 focus:ring-blue-500"
                    />
                    <div>
                      <div className="text-xs font-bold text-slate-900 flex items-center gap-1.5">
                        <Globe className="w-3.5 h-3.5 text-blue-600" />
                        <span>All Projects (Default)</span>
                      </div>
                      <p className="text-[12px] text-slate-500 mt-0.5">
                        This user has full access to all current ({websites.length}) and future projects.
                      </p>
                    </div>
                  </label>

                  {/* Option 2: Specific Projects */}
                  <label
                    className={`flex items-start gap-3 p-3 rounded-xl border cursor-pointer transition ${
                      formData.scopeType === 'custom'
                        ? 'bg-blue-50/50 border-blue-300 ring-1 ring-blue-200'
                        : 'bg-slate-50 border-slate-200 hover:bg-slate-100'
                    }`}
                  >
                    <input
                      type="radio"
                      name="scopeType"
                      checked={formData.scopeType === 'custom'}
                      onChange={() => setFormData({ ...formData, scopeType: 'custom' })}
                      className="mt-0.5 text-blue-600 focus:ring-blue-500"
                    />
                    <div>
                      <div className="text-xs font-bold text-slate-900 flex items-center gap-1.5">
                        <FolderKanban className="w-3.5 h-3.5 text-slate-700" />
                        <span>Specific Projects (1 or Multiple)</span>
                      </div>
                      <p className="text-[12px] text-slate-500 mt-0.5">
                        Restrict this user's access only to selected client projects.
                      </p>
                    </div>
                  </label>
                </div>

                {/* Specific Projects Checkbox List */}
                {formData.scopeType === 'custom' && (
                  <div className="mt-3 p-3 bg-slate-50 border border-slate-200 rounded-xl space-y-2 max-h-48 overflow-y-auto">
                    <div className="flex items-center justify-between pb-1.5 border-b border-slate-200 text-[12px]">
                      <span className="font-bold text-slate-700">Select Accessible Projects:</span>
                      <div className="flex gap-2">
                        <button
                          type="button"
                          onClick={() => setFormData({ ...formData, selectedProjectIds: websites.map(w => w.id) })}
                          className="font-semibold text-blue-700 hover:underline"
                        >
                          Select All
                        </button>
                        <span>·</span>
                        <button
                          type="button"
                          onClick={() => setFormData({ ...formData, selectedProjectIds: [] })}
                          className="font-semibold text-slate-500 hover:underline"
                        >
                          Clear All
                        </button>
                      </div>
                    </div>

                    {websites.map(site => {
                      const isSelected = formData.selectedProjectIds.includes(site.id);
                      return (
                        <label
                          key={site.id}
                          className="flex items-center gap-2.5 p-1.5 hover:bg-white rounded-lg cursor-pointer transition text-xs"
                        >
                          <input
                            type="checkbox"
                            checked={isSelected}
                            onChange={() => handleToggleProjectCheckbox(site.id)}
                            className="rounded text-blue-600 focus:ring-blue-500"
                          />
                          <span className="font-medium text-slate-800">{site.name}</span>
                          <span className="text-[12px] text-slate-400 font-mono">({site.domain})</span>
                        </label>
                      );
                    })}

                    {formErrors.projects && (
                      <p className="text-[12px] text-rose-600 pt-1 font-semibold">{formErrors.projects}</p>
                    )}
                  </div>
                )}
              </div>

              {/* Action Buttons */}
              <div className="flex items-center justify-end gap-2.5 pt-4 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setIsModalOpen(false)}
                  className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold rounded-xl transition"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSaving}
                  className="disabled:opacity-60 px-5 py-2 bg-blue-600 hover:bg-blue-700 text-white font-bold rounded-xl text-xs flex items-center gap-1.5 shadow-xs transition-all"
                >
                  <Check className="w-3.5 h-3.5" />
                  <span>{editingUserId ? 'Save Changes' : 'Create User'}</span>
                </button>
              </div>
            </form>
        </Modal>
      )}

      {/* DELETE CONFIRMATION MODAL */}
      {deleteConfirmUser && (
        <Modal onClose={() => setDeleteConfirmUser(null)} labelledBy="delete-user-title" className="bg-white border border-slate-200 rounded-2xl shadow-2xl max-w-md" bodyClassName="p-6 space-y-4">
            <div className="w-12 h-12 rounded-full bg-rose-100 text-rose-600 flex items-center justify-center mx-auto">
              <Trash2 className="w-6 h-6" />
            </div>

            <div className="text-center space-y-1.5">
              <h3 id="delete-user-title" className="text-base font-bold text-slate-900">Delete User Account</h3>
              <p className="text-xs text-slate-600">
                Are you sure you want to permanently delete the account for{' '}
                <strong className="text-slate-900">{deleteConfirmUser.name}</strong> ({deleteConfirmUser.email})?
              </p>
            </div>

            <div className="flex items-center justify-center gap-2 pt-2">
              <button
                type="button"
                data-autofocus
                onClick={() => setDeleteConfirmUser(null)}
                className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold rounded-xl transition"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmDelete}
                className="px-5 py-2 bg-rose-600 hover:bg-rose-700 text-white font-bold rounded-xl text-xs shadow-xs transition"
              >
                Delete User
              </button>
            </div>
        </Modal>
      )}

    </div>
  );
};
