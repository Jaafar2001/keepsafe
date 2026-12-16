'use strict';

/** Icon keys the client knows how to render. Anything else is rejected. */
const CATEGORY_ICONS = [
  'folder', 'award', 'graduation-cap', 'id-card', 'file-text', 'house', 'briefcase', 'heart', 'car',
  'plane', 'wallet', 'key', 'shield', 'book', 'code', 'link', 'image', 'calendar', 'map-pin', 'star',
  'gift', 'music', 'camera', 'globe', 'lock', 'package', 'receipt', 'stethoscope', 'baby', 'dog',
];

const DEFAULT_CATEGORIES = [
  { name: 'General', color: '#64748b', icon: 'folder' },
  { name: 'Certificates', color: '#f59e0b', icon: 'award' },
  { name: 'Academic', color: '#6366f1', icon: 'graduation-cap' },
  { name: 'Identification', color: '#ef4444', icon: 'id-card' },
  { name: 'Personal Records', color: '#10b981', icon: 'file-text' },
  { name: 'Household', color: '#0ea5e9', icon: 'house' },
];

module.exports = { CATEGORY_ICONS, DEFAULT_CATEGORIES };
