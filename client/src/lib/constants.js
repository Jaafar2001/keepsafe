import {
  Award, Baby, Book, Briefcase, Calendar, Camera, Car, Code, CodeXml, Dog, FileText, Folder, Gift, Globe,
  GraduationCap, Heart, House, IdCard, Image, Key, Link, Lock, MapPin, Music, Package, Plane, Receipt,
  Shield, Star, Stethoscope, StickyNote, Wallet, CalendarDays,
} from 'lucide-react';

/** Item types drive which fields the form shows. */
export const ITEM_TYPES = {
  document: { label: 'Document', plural: 'Documents', icon: FileText, hint: 'Certificates, IDs, contracts, scans' },
  note: { label: 'Note', plural: 'Notes', icon: StickyNote, hint: 'Private notes and records' },
  link: { label: 'Link', plural: 'Links', icon: Link, hint: 'Websites and accounts' },
  image: { label: 'Image', plural: 'Images', icon: Image, hint: 'Photos and scans' },
  code: { label: 'Code snippet', plural: 'Code snippets', icon: CodeXml, hint: 'Commands, configs, scripts' },
  date: { label: 'Important date', plural: 'Important dates', icon: CalendarDays, hint: 'Birthdays, renewals, deadlines' },
  location: { label: 'Physical item', plural: 'Physical items', icon: MapPin, hint: 'Where something is kept' },
};
export const ITEM_TYPE_KEYS = Object.keys(ITEM_TYPES);

/** Must match CATEGORY_ICONS on the server. */
export const CATEGORY_ICONS = {
  folder: Folder, award: Award, 'graduation-cap': GraduationCap, 'id-card': IdCard, 'file-text': FileText,
  house: House, briefcase: Briefcase, heart: Heart, car: Car, plane: Plane, wallet: Wallet, key: Key,
  shield: Shield, book: Book, code: Code, link: Link, image: Image, calendar: Calendar, 'map-pin': MapPin,
  star: Star, gift: Gift, music: Music, camera: Camera, globe: Globe, lock: Lock, package: Package,
  receipt: Receipt, stethoscope: Stethoscope, baby: Baby, dog: Dog,
};

export const CATEGORY_COLORS = [
  '#1f5c52', '#2f6fb0', '#6366f1', '#8b5cf6', '#c0397a', '#ef4444',
  '#e07a1f', '#b8862f', '#65a30d', '#10b981', '#0ea5e9', '#64748b',
];

export const SORT_OPTIONS = [
  { value: 'newest', label: 'Newest first' },
  { value: 'oldest', label: 'Oldest first' },
  { value: 'updated', label: 'Recently updated' },
  { value: 'title_asc', label: 'Title A–Z' },
  { value: 'title_desc', label: 'Title Z–A' },
  { value: 'expiring', label: 'Expiring soonest' },
];

export const FILE_TYPE_OPTIONS = [
  { value: '', label: 'Any attachment status' },
  { value: 'any', label: 'Has files' },
  { value: 'none', label: 'No files' },
  { value: 'pdf', label: 'PDF' },
  { value: 'image', label: 'Images' },
  { value: 'document', label: 'Word & text documents' },
  { value: 'spreadsheet', label: 'Spreadsheets' },
  { value: 'text', label: 'Plain text' },
  { value: 'archive', label: 'ZIP archives' },
];

export const DATE_FIELD_OPTIONS = [
  { value: 'created', label: 'Date added' },
  { value: 'updated', label: 'Last updated' },
  { value: 'expires', label: 'Expiry date' },
  { value: 'event', label: 'Event date' },
];

export const REPEAT_OPTIONS = [
  { value: 'none', label: 'Does not repeat' },
  { value: 'daily', label: 'Every day' },
  { value: 'weekly', label: 'Every week' },
  { value: 'monthly', label: 'Every month' },
  { value: 'yearly', label: 'Every year' },
];

export const ALLOWED_EXTENSIONS = [
  'pdf', 'png', 'jpg', 'jpeg', 'gif', 'webp', 'doc', 'docx', 'pptx', 'odt', 'rtf',
  'xls', 'xlsx', 'ods', 'csv', 'txt', 'md', 'json', 'zip',
];
export const MAX_UPLOAD_MB = 25;
