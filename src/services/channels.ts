/** GA4 default channel groups. */
export const GA4_CHANNELS = ['Organic Search', 'Organic Video', 'Organic Shopping', 'Organic Social', 'Referral', 'AI Assistant', 'Direct', 'Paid Search', 'Paid Social', 'Paid Video', 'Paid Shopping', 'Paid Other', 'Display', 'Cross-network', 'Email', 'SMS', 'Mobile Push Notifications', 'Affiliates', 'Audio', 'Unassigned'];

/** Traffic that SEO work earns: search engines, links from other sites and AI assistants. */
export const DEFAULT_SEO_CHANNELS = ['Organic Search', 'Organic Video', 'Organic Shopping', 'Referral', 'AI Assistant'];

export const seoChannelSet = (list?: string[]): Set<string> => new Set(Array.isArray(list) && list.length ? list : DEFAULT_SEO_CHANNELS);

/** "Organic Search, Referral and AI Assistant" */
export const seoChannelLabel = (list?: string[]): string => {
  const a = Array.from(seoChannelSet(list));
  return a.length > 1 ? a.slice(0, -1).join(', ') + ' and ' + a[a.length - 1] : a[0];
};
