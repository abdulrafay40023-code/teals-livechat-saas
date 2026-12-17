'use client';

import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { Calendar, Clock, User, Mail, Phone, CheckCircle2, Sparkles, Send, ArrowRight, Upload, Paperclip } from 'lucide-react';
import { PATCH_PROMOS_PRODUCT_GROUPS, PATCH_PROMOS_BACKINGS, WebsiteTheme } from '@/lib/websites-config';

export interface SubmittedBookingData {
  name?: string;
  email?: string;
  phone?: string;
  date?: string;
  time?: string;
  service?: string;
  visitorTimezone?: string;
  clientDate?: string;
  clientTime?: string;
  pktDate?: string;
  pktTime?: string;
  // Patch & Promos Fast Quote fields
  width?: string;
  height?: string;
  product?: string;
  backing?: string;
  quantity?: string;
  instructions?: string;
  hearAboutUs?: string;
  budget?: string;
  artworkName?: string;
  artworkUrl?: string;
}

interface ConsultationBookingCardProps {
  conversationId: string;
  visitorToken?: string;
  propertySlug?: string;
  theme?: WebsiteTheme;
  initialName?: string;
  initialEmail?: string;
  initialPhone?: string;
  availableServices?: string[];
  alreadySubmittedData?: SubmittedBookingData;
  onBookingSubmitted?: (data: {
    name: string;
    email: string;
    phone: string;
    date: string;
    time: string;
    service: string;
    width?: string;
    height?: string;
    product?: string;
    backing?: string;
    quantity?: string;
    instructions?: string;
    hearAboutUs?: string;
    budget?: string;
    artworkName?: string;
    artworkUrl?: string;
  }) => void;
}

const DEFAULT_SERVICES = [
  'Amazon FBA Automation & Management',
  'Shopify Dropshipping & Store Setup',
  'Walmart Dropshipping & Automation',
  'TikTok Shop Automation',
  'Etsy & eBay Store Scaling',
  'E-book Publishing & Author Services',
  '1-on-1 E-commerce Consultation'
];

function generate24HourTimeSlots() {
  const slots: { value: string; label: string }[] = [];
  for (let hour = 0; hour < 24; hour++) {
    for (let min = 0; min < 60; min += 5) {
      const hStr = hour.toString().padStart(2, '0');
      const mStr = min.toString().padStart(2, '0');
      const value = `${hStr}:${mStr}`;

      const period = hour >= 12 ? 'PM' : 'AM';
      let displayHour = hour % 12;
      if (displayHour === 0) displayHour = 12;
      const displayHStr = displayHour.toString().padStart(2, '0');

      let tag = '';
      if (hour === 0 && min === 0) tag = ' (Midnight)';
      else if (hour === 12 && min === 0) tag = ' (Noon)';

      const label = `${displayHStr}:${mStr} ${period}${tag}`;
      slots.push({ value, label });
    }
  }
  return slots;
}

const TIME_SLOTS = generate24HourTimeSlots();

const COMMON_TIMEZONES = [
  { value: 'America/New_York', label: 'Eastern Time (New York, FL, Atlanta · EST/EDT)' },
  { value: 'America/Chicago', label: 'Central Time (Chicago, Wisconsin, Texas · CST/CDT)' },
  { value: 'America/Denver', label: 'Mountain Time (Denver, Colorado, Utah · MST/MDT)' },
  { value: 'America/Los_Angeles', label: 'Pacific Time (LA, San Francisco, Seattle · PST/PDT)' },
  { value: 'America/Phoenix', label: 'Arizona Time (Phoenix · MST)' },
  { value: 'America/Anchorage', label: 'Alaska Time (AKST/AKDT)' },
  { value: 'Pacific/Honolulu', label: 'Hawaii Time (HST)' },
  { value: 'Europe/London', label: 'London / UK Time (GMT/BST)' },
  { value: 'Europe/Paris', label: 'Central Europe (Paris, Berlin, Rome · CET)' },
  { value: 'Asia/Dubai', label: 'Dubai / UAE Time (GST)' },
  { value: 'Asia/Karachi', label: 'Pakistan Time (PKT)' },
  { value: 'Asia/Kolkata', label: 'India Time (IST)' },
  { value: 'Australia/Sydney', label: 'Sydney, Australia (AEST/AEDT)' },
];

export const ConsultationBookingCard: React.FC<ConsultationBookingCardProps> = ({
  conversationId,
  visitorToken,
  propertySlug = 'amz-solutions-hub',
  theme,
  initialName = '',
  initialEmail = '',
  initialPhone = '',
  availableServices = DEFAULT_SERVICES,
  alreadySubmittedData,
  onBookingSubmitted,
}) => {
  const isPatchPromos = propertySlug === 'patch-and-promos';
  const [name, setName] = useState(alreadySubmittedData?.name || initialName || '');
  const [email, setEmail] = useState(alreadySubmittedData?.email || initialEmail || '');
  const [phone, setPhone] = useState(alreadySubmittedData?.phone || initialPhone || '');
  const [service, setService] = useState(
    alreadySubmittedData?.service || (isPatchPromos ? 'Custom Product Quote' : availableServices[0] || DEFAULT_SERVICES[0])
  );

  // Patch & Promos Fast Quote fields (strictly scoped to patch-and-promos)
  const [width, setWidth] = useState(alreadySubmittedData?.width || '');
  const [height, setHeight] = useState(alreadySubmittedData?.height || '');
  const [product, setProduct] = useState(alreadySubmittedData?.product || '');
  const [backing, setBacking] = useState(alreadySubmittedData?.backing || '');
  const [quantity, setQuantity] = useState(alreadySubmittedData?.quantity || '');
  const [instructions, setInstructions] = useState(alreadySubmittedData?.instructions || '');
  const [hearAboutUs, setHearAboutUs] = useState(alreadySubmittedData?.hearAboutUs || '');
  const [budget, setBudget] = useState(alreadySubmittedData?.budget || '');
  const [artworkName, setArtworkName] = useState(alreadySubmittedData?.artworkName || '');
  const [artworkUrl, setArtworkUrl] = useState(alreadySubmittedData?.artworkUrl || '');
  const [uploadingFile, setUploadingFile] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  
  // Detect visitor local timezone (auto-detected from browser, enhanced by GeoIP)
  const [visitorTimezone, setVisitorTimezone] = useState<string>(() => {
    try {
      return Intl.DateTimeFormat().resolvedOptions().timeZone || 'America/New_York';
    } catch {
      return 'America/New_York';
    }
  });

  // Automatically fetch exact IP timezone from server edge
  useEffect(() => {
    let active = true;
    fetch('/api/visitor/geo')
      .then(res => res.json())
      .then(data => {
        if (active && data?.timezone && typeof data.timezone === 'string') {
          try {
            new Intl.DateTimeFormat('en-US', { timeZone: data.timezone });
            setVisitorTimezone(data.timezone);
          } catch {}
        }
      })
      .catch(() => {});
    return () => { active = false; };
  }, []);

  const currentVisitorLocalTime = React.useMemo(() => {
    try {
      return new Intl.DateTimeFormat('en-US', {
        timeZone: visitorTimezone,
        hour: 'numeric',
        minute: '2-digit',
        hour12: true
      }).format(new Date());
    } catch {
      return '';
    }
  }, [visitorTimezone]);

  // Calculate local date YYYY-MM-DD for any timezone with optional day offset
  const getVisitorLocalDate = (tz: string, dayOffset = 0) => {
    try {
      const d = new Date();
      if (dayOffset !== 0) d.setDate(d.getDate() + dayOffset);
      return new Intl.DateTimeFormat('en-CA', {
        timeZone: tz,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
      }).format(d);
    } catch {
      const d = new Date();
      if (dayOffset !== 0) d.setDate(d.getDate() + dayOffset);
      return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    }
  };

  // Minimum allowed date: visitor's exact local date onwards!
  // Past dates (yesterday, day before yesterday) are strictly disabled and unselectable!
  const minDateStr = getVisitorLocalDate(visitorTimezone, 0);
  const defaultDateStr = getVisitorLocalDate(visitorTimezone, 0);

  // Helper to get visitor's current minutes from midnight in their local timezone
  const getVisitorMinutesFromMidnight = React.useCallback((tz: string) => {
    try {
      const parts = new Intl.DateTimeFormat('en-US', {
        timeZone: tz,
        hour: 'numeric',
        minute: 'numeric',
        hour12: false
      }).formatToParts(new Date());
      let h = 0, m = 0;
      for (const p of parts) {
        if (p.type === 'hour') h = parseInt(p.value, 10) % 24;
        if (p.type === 'minute') m = parseInt(p.value, 10);
      }
      return h * 60 + m;
    } catch {
      const now = new Date();
      return now.getHours() * 60 + now.getMinutes();
    }
  }, []);

  // Compute next available upcoming slot (current local time + 15 mins buffer, rounded to next 5 mins)
  const getNextAvailableSlot = React.useCallback((tz: string) => {
    try {
      const currentMins = getVisitorMinutesFromMidnight(tz);
      const targetMins = Math.ceil((currentMins + 15) / 5) * 5;
      if (targetMins < 24 * 60) {
        const slotH = Math.floor(targetMins / 60);
        const slotM = targetMins % 60;
        return `${String(slotH).padStart(2, '0')}:${String(slotM).padStart(2, '0')}`;
      }
    } catch {}
    return '14:00';
  }, [getVisitorMinutesFromMidnight]);

  const currentVisitorLocalMins = React.useMemo(() => {
    return getVisitorMinutesFromMidnight(visitorTimezone);
  }, [visitorTimezone, getVisitorMinutesFromMidnight]);

  const [date, setDate] = useState(alreadySubmittedData?.date || defaultDateStr);
  const [time, setTime] = useState(() => {
    if (alreadySubmittedData?.time) {
      const matched = TIME_SLOTS.find(
        (s) => s.value === alreadySubmittedData.time || s.label.startsWith(alreadySubmittedData.time!)
      );
      if (matched) return matched.value;
    }
    return getNextAvailableSlot(visitorTimezone);
  });
  const [submitted, setSubmitted] = useState(Boolean(alreadySubmittedData));
  const [submittedData, setSubmittedData] = useState(alreadySubmittedData || null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Exact timezone date-time parser
  const getExactDateInTimezone = (dateStr: string, timeStr: string, timeZone: string): Date => {
    try {
      const [year, month, day] = dateStr.split('-').map(Number);
      const [hour, minute] = timeStr.split(':').map(Number);
      let target = new Date(Date.UTC(year, month - 1, day, hour || 0, minute || 0, 0));
      const targetMs = target.getTime();
      for (let i = 0; i < 3; i++) {
        const parts = new Intl.DateTimeFormat('en-US', {
          timeZone,
          year: 'numeric',
          month: '2-digit',
          day: '2-digit',
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit',
          hour12: false,
        }).formatToParts(target);
        const p: Record<string, string> = {};
        parts.forEach((pt) => { p[pt.type] = pt.value; });
        let h = parseInt(p.hour, 10);
        if (h === 24) h = 0;
        const localAsUtc = Date.UTC(
          parseInt(p.year, 10),
          parseInt(p.month, 10) - 1,
          parseInt(p.day, 10),
          h,
          parseInt(p.minute, 10),
          parseInt(p.second, 10)
        );
        const offset = localAsUtc - targetMs;
        target = new Date(target.getTime() - offset);
      }
      return target;
    } catch {
      const [year, month, day] = dateStr.split('-').map(Number);
      const [hour, minute] = timeStr.split(':').map(Number);
      return new Date(year, month - 1, day, hour || 0, minute || 0, 0);
    }
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 3 * 1024 * 1024) {
      setError('Artwork file must be 3 MB or smaller.');
      return;
    }
    setError(null);
    setUploadingFile(true);
    try {
      const fd = new FormData();
      fd.append('file', file);
      const res = await fetch('/api/chat/quote-upload', {
        method: 'POST',
        body: fd,
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.success) {
        throw new Error(json.error || 'Failed to upload file');
      }
      setArtworkName(json.fileName || file.name);
      setArtworkUrl(json.publicUrl || json.url || '');
    } catch (uploadErr: unknown) {
      const msg = uploadErr instanceof Error ? uploadErr.message : 'Artwork upload failed';
      setError(msg);
    } finally {
      setUploadingFile(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isPatchPromos && !quantity.trim()) {
      setError('Please enter desired quantity');
      return;
    }
    if (uploadingFile) {
      setError('Please wait for your artwork file to finish uploading');
      return;
    }
    if (!name.trim()) {
      setError('Please enter your full name');
      return;
    }
    if (!email.trim() || !email.includes('@')) {
      setError('Please enter a valid email address');
      return;
    }
    if (!phone.trim()) {
      setError('Please provide a contact phone number');
      return;
    }
    if (!date) {
      setError('Please select a preferred date');
      return;
    }

    setError(null);
    setSubmitting(true);

    try {
      const selectedSlot = TIME_SLOTS.find((s) => s.value === time) || { value: time, label: time };
      const timeLabel = selectedSlot.label.replace(/\s*\((Midnight|Noon)\)/i, '');

      // Parse selected date and time in visitor's local timezone
      const exactDate = getExactDateInTimezone(date, selectedSlot.value || time, visitorTimezone);
      const scheduledIso = exactDate.toISOString();

      // Convert accurately to Pakistan Time [PKT] (Asia/Karachi)
      let pktTime = timeLabel;
      let pktDate = date;
      try {
        pktTime = new Intl.DateTimeFormat('en-US', {
          timeZone: 'Asia/Karachi',
          hour: 'numeric',
          minute: '2-digit',
          hour12: true
        }).format(exactDate);

        pktDate = new Intl.DateTimeFormat('en-CA', {
          timeZone: 'Asia/Karachi'
        }).format(exactDate); // Format: YYYY-MM-DD
      } catch (tzErr) {
        console.warn('PKT conversion error in browser:', tzErr);
      }

      const effectiveService = isPatchPromos
        ? [product || 'Custom Product Quote', quantity.trim() ? `Qty: ${quantity.trim()}` : '', backing ? backing : '']
            .filter(Boolean)
            .join(' | ')
        : service;

      const payload = {
        conversationId,
        visitorToken,
        propertySlug,
        name: name.trim(),
        email: email.trim(),
        phone: phone.trim(),
        date,
        time: timeLabel,
        rawTime: selectedSlot.value,
        service: effectiveService,
        visitorTimezone,
        scheduledIso,
        pktTime,
        pktDate,
        clientTime: timeLabel,
        clientDate: date,
        ...(isPatchPromos
          ? {
              width: width.trim(),
              height: height.trim(),
              product: product || 'Custom Product Quote',
              backing: backing || '',
              quantity: quantity.trim(),
              instructions: instructions.trim(),
              hearAboutUs: hearAboutUs.trim(),
              budget: budget.trim(),
              artworkName: artworkName.trim(),
              artworkUrl: artworkUrl.trim(),
            }
          : {}),
      };

      const res = await fetch('/api/chat/booking', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });

      if (!res.ok) {
        const errJson = await res.json().catch(() => ({}));
        throw new Error(errJson.error || 'Failed to submit booking');
      }

      setSubmitted(true);
      setSubmittedData(payload);
      if (onBookingSubmitted) {
        onBookingSubmitted(payload);
      }
    } catch (err: unknown) {
      console.error('[BOOKING_SUBMIT_ERR]', err);
      const msg = err instanceof Error ? err.message : 'Error submitting booking';
      setError(msg);
    } finally {
      setSubmitting(false);
    }
  };

  if (submitted && submittedData) {
    const displayClientDate = (submittedData as any).clientDate || submittedData.date;
    const displayClientTime = (submittedData as any).clientTime || submittedData.time;
    const displayTz = (submittedData as any).visitorTimezone || visitorTimezone;
    const submittedWidth = (submittedData as any).width;
    const submittedHeight = (submittedData as any).height;
    const submittedProduct = (submittedData as any).product;
    const submittedBacking = (submittedData as any).backing;
    const submittedQty = (submittedData as any).quantity;
    const submittedBudget = (submittedData as any).budget;
    const submittedHear = (submittedData as any).hearAboutUs;
    const submittedInstructions = (submittedData as any).instructions;
    const submittedArtworkName = (submittedData as any).artworkName;
    const submittedArtworkUrl = (submittedData as any).artworkUrl;

    return (
      <div className={`mt-2.5 p-3.5 rounded-xl bg-gradient-to-br ${isPatchPromos ? 'from-[#0e2b5c] to-[#081734] border-amber-400/50' : 'from-emerald-950/60 to-[#0e1726] border-emerald-500/40'} border text-left shadow-lg`}>
        <div className={`flex items-center space-x-2 ${isPatchPromos ? 'text-amber-400' : 'text-emerald-400'} mb-2`}>
          <CheckCircle2 className="w-5 h-5 flex-shrink-0" />
          <span className="text-xs font-bold tracking-tight">
            {isPatchPromos ? 'Fast Quote & Consultation Confirmed!' : 'Consultation Booking Confirmed!'}
          </span>
        </div>
        <div className={`text-[11px] text-gray-300 space-y-1 bg-black/30 p-2.5 rounded-lg border ${isPatchPromos ? 'border-amber-400/20' : 'border-emerald-500/20'}`}>
          {isPatchPromos && submittedProduct && (
            <div><span className="text-gray-400">Product:</span> <span className="text-amber-300 font-semibold">{submittedProduct}</span></div>
          )}
          {isPatchPromos && (submittedWidth || submittedHeight) && (
            <div><span className="text-gray-400">Dimensions:</span> <span className="text-white font-medium">{[submittedWidth ? `W: ${submittedWidth}` : '', submittedHeight ? `H: ${submittedHeight}` : ''].filter(Boolean).join(' × ')}</span></div>
          )}
          {isPatchPromos && submittedBacking && (
            <div><span className="text-gray-400">Backing:</span> <span className="text-white font-medium">{submittedBacking}</span></div>
          )}
          {isPatchPromos && submittedQty && (
            <div><span className="text-gray-400">Quantity:</span> <strong className="text-white">{submittedQty}</strong></div>
          )}
          {isPatchPromos && submittedBudget && (
            <div><span className="text-gray-400">Budget:</span> <span className="text-emerald-300 font-medium">{submittedBudget}</span></div>
          )}
          {isPatchPromos && submittedHear && (
            <div><span className="text-gray-400">Source:</span> <span className="text-gray-200">{submittedHear}</span></div>
          )}
          {isPatchPromos && submittedInstructions && (
            <div><span className="text-gray-400">Instructions:</span> <span className="text-gray-200">{submittedInstructions}</span></div>
          )}
          {isPatchPromos && submittedArtworkUrl && (
            <div>
              <span className="text-gray-400">Artwork:</span>{' '}
              <a href={submittedArtworkUrl} target="_blank" rel="noopener noreferrer" className="text-amber-300 underline font-medium">
                {submittedArtworkName || 'View Uploaded File'}
              </a>
            </div>
          )}
          <div><span className="text-gray-400">Date:</span> <strong className="text-white">{displayClientDate}</strong></div>
          <div><span className="text-gray-400">Time:</span> <strong className="text-white">{displayClientTime}</strong> <span className="text-emerald-400 text-[10px]">({(displayTz || 'America/New_York').replace(/_/g, ' ')})</span></div>
          {!isPatchPromos && (
            <div><span className="text-gray-400">Service:</span> <span className="text-emerald-300 font-medium">{submittedData.service}</span></div>
          )}
          <div><span className="text-gray-400">Confirmation Sent To:</span> <span className="text-blue-300">{submittedData.email}</span></div>
        </div>
        <p className="text-[10px] text-gray-300 mt-2 leading-relaxed">
          {isPatchPromos
            ? 'We received your quote request & consultation slot! Our team will reply within 1 hour with pricing and send your Zoom link before your call.'
            : 'Zoom meeting link has been dispatched to your email. Our team is excited to speak with you at your scheduled local time!'}
        </p>
      </div>
    );
  }

  return (
    <div
      className={`mt-2.5 p-3.5 rounded-xl text-left shadow-xl max-w-full border ${isPatchPromos ? 'bg-[#0e2b5c] border-amber-400/40' : ''}`}
      style={!isPatchPromos && theme ? { backgroundColor: theme.panelBg, borderColor: theme.borderColor } : (!isPatchPromos ? { backgroundColor: '#0b1222', borderColor: 'rgba(59,130,246,0.3)' } : undefined)}
    >
      <div className={`flex items-center space-x-2 mb-2 pb-2 border-b ${isPatchPromos ? 'border-white/15' : 'border-white/10'}`}>
        <div
          className={`w-6 h-6 rounded-lg flex items-center justify-center flex-shrink-0 border ${isPatchPromos ? 'bg-amber-400/15 border-amber-400/40 text-amber-400' : ''}`}
          style={!isPatchPromos && theme ? { backgroundColor: theme.badgeBg, borderColor: theme.borderColor, color: theme.badgeText } : (!isPatchPromos ? { backgroundColor: 'rgba(37,99,235,0.2)', borderColor: 'rgba(59,130,246,0.3)', color: '#60a5fa' } : undefined)}
        >
          {isPatchPromos ? <Sparkles className="w-3.5 h-3.5" /> : <Calendar className="w-3.5 h-3.5" />}
        </div>
        <div>
          <h4 className={`text-xs font-extrabold tracking-tight ${isPatchPromos ? 'text-amber-400' : 'text-white'}`}>
            {isPatchPromos ? 'Fast Quote & Consultation' : 'Free Consultation & Estimate'}
          </h4>
          <p className={`text-[10px] ${isPatchPromos ? 'text-blue-100/80' : 'text-gray-400'}`}>
            {isPatchPromos ? 'Send details and we will reply within 1 hour' : 'Select your preferred date & time for a Zoom call'}
          </p>
        </div>
      </div>

      {error && (
        <div className="mb-2.5 p-2 rounded-lg bg-rose-500/15 border border-rose-500/30 text-[11px] text-rose-200">
          {error}
        </div>
      )}

      <form onSubmit={handleSubmit} className="space-y-2">
        {isPatchPromos ? (
          <>
            <div className="grid grid-cols-2 gap-1.5">
              <input
                type="text"
                value={width}
                onChange={(e) => setWidth(e.target.value)}
                placeholder="Width"
                aria-label="Width"
                className="w-full bg-white text-slate-900 placeholder-slate-400 border border-slate-200 focus:border-amber-400 rounded-md px-2.5 py-1.5 text-xs focus:outline-none"
              />
              <input
                type="text"
                value={height}
                onChange={(e) => setHeight(e.target.value)}
                placeholder="Height"
                aria-label="Height"
                className="w-full bg-white text-slate-900 placeholder-slate-400 border border-slate-200 focus:border-amber-400 rounded-md px-2.5 py-1.5 text-xs focus:outline-none"
              />
            </div>

            <div className="grid grid-cols-2 gap-1.5">
              <select
                value={product}
                onChange={(e) => setProduct(e.target.value)}
                aria-label="Product"
                className="w-full bg-white text-slate-900 border border-slate-200 focus:border-amber-400 rounded-md px-2 py-1.5 text-xs focus:outline-none"
              >
                <option value="">Product</option>
                {PATCH_PROMOS_PRODUCT_GROUPS.map((grp) => (
                  <optgroup key={grp.group} label={grp.group}>
                    {grp.items.map((item) => (
                      <option key={item} value={item}>
                        {item}
                      </option>
                    ))}
                  </optgroup>
                ))}
              </select>

              <select
                value={backing}
                onChange={(e) => setBacking(e.target.value)}
                aria-label="Backing"
                className="w-full bg-white text-slate-900 border border-slate-200 focus:border-amber-400 rounded-md px-2 py-1.5 text-xs focus:outline-none"
              >
                <option value="">Backing</option>
                {PATCH_PROMOS_BACKINGS.map((b) => (
                  <option key={b} value={b}>
                    {b}
                  </option>
                ))}
              </select>
            </div>

            <div className="grid grid-cols-2 gap-1.5">
              <input
                type="text"
                value={quantity}
                onChange={(e) => setQuantity(e.target.value)}
                placeholder="Quantity*"
                aria-label="Quantity"
                required
                className="w-full bg-white text-slate-900 placeholder-slate-400 border border-slate-200 focus:border-amber-400 rounded-md px-2.5 py-1.5 text-xs focus:outline-none"
              />
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Name*"
                aria-label="Name"
                required
                className="w-full bg-white text-slate-900 placeholder-slate-400 border border-slate-200 focus:border-amber-400 rounded-md px-2.5 py-1.5 text-xs focus:outline-none"
              />
            </div>

            <div className="grid grid-cols-2 gap-1.5">
              <input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="Email*"
                aria-label="Email"
                required
                className="w-full bg-white text-slate-900 placeholder-slate-400 border border-slate-200 focus:border-amber-400 rounded-md px-2.5 py-1.5 text-xs focus:outline-none"
              />
              <input
                type="tel"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="+1 Phone*"
                aria-label="Phone"
                required
                className="w-full bg-white text-slate-900 placeholder-slate-400 border border-slate-200 focus:border-amber-400 rounded-md px-2.5 py-1.5 text-xs focus:outline-none"
              />
            </div>

            <textarea
              rows={2}
              value={instructions}
              onChange={(e) => setInstructions(e.target.value)}
              placeholder="Instructions"
              aria-label="Instructions"
              className="w-full bg-white text-slate-900 placeholder-slate-400 border border-slate-200 focus:border-amber-400 rounded-md px-2.5 py-1.5 text-xs focus:outline-none resize-none"
            />

            <input
              type="text"
              value={hearAboutUs}
              onChange={(e) => setHearAboutUs(e.target.value)}
              placeholder="How did you hear about us ?"
              aria-label="How did you hear about us"
              className="w-full bg-white text-slate-900 placeholder-slate-400 border border-slate-200 focus:border-amber-400 rounded-md px-2.5 py-1.5 text-xs focus:outline-none"
            />

            <input
              type="text"
              value={budget}
              onChange={(e) => setBudget(e.target.value)}
              placeholder="Your budget"
              aria-label="Your budget"
              className="w-full bg-white text-slate-900 placeholder-slate-400 border border-slate-200 focus:border-amber-400 rounded-md px-2.5 py-1.5 text-xs focus:outline-none"
            />

            <div className="pt-0.5 space-y-1">
              <div className="flex items-center justify-between text-[10px] text-blue-100/90">
                <span className="truncate flex items-center space-x-1">
                  <Paperclip className="w-3 h-3 text-amber-300 flex-shrink-0" />
                  <span className="truncate">
                    {uploadingFile ? 'Uploading file...' : artworkName ? artworkName : 'No File Chosen'}
                  </span>
                </span>
                {artworkName && !uploadingFile && (
                  <button
                    type="button"
                    onClick={() => {
                      setArtworkName('');
                      setArtworkUrl('');
                      if (fileInputRef.current) fileInputRef.current.value = '';
                    }}
                    className="text-[10px] text-amber-300 hover:text-amber-200 underline ml-2 flex-shrink-0 cursor-pointer"
                  >
                    Remove
                  </button>
                )}
              </div>
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*,.pdf,.ai,.eps,.svg,.psd,.cdr,.zip"
                onChange={handleFileChange}
                className="hidden"
              />
              <button
                type="button"
                disabled={uploadingFile}
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex items-center space-x-1.5 bg-white hover:bg-slate-100 text-[#0e2b5c] font-bold text-[10px] tracking-wide px-3 py-1.5 rounded-md shadow-sm transition-colors disabled:opacity-50 cursor-pointer"
              >
                <Upload className="w-3 h-3" />
                <span>{uploadingFile ? 'UPLOADING...' : 'UPLOAD FILE HERE'}</span>
              </button>
            </div>

            <div className="pt-1 border-t border-white/15">
              <p className="text-[10px] font-bold text-amber-300 uppercase tracking-wide mb-1">
                Book Consultation Call
              </p>
            </div>
          </>
        ) : (
          <>
            <div>
              <label className="block text-[10px] font-semibold text-gray-300 mb-0.5">
                Full Name <span className="text-rose-400">*</span>
              </label>
              <div className="relative">
                <input
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g. John Doe"
                  required
                  className="w-full bg-[#131d33] border border-gray-700 focus:border-blue-500 rounded-lg px-2.5 py-1.5 text-xs text-white placeholder-gray-500 focus:outline-none transition-colors"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-[10px] font-semibold text-gray-300 mb-0.5">
                  Email <span className="text-rose-400">*</span>
                </label>
                <input
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@example.com"
                  required
                  className="w-full bg-[#131d33] border border-gray-700 focus:border-blue-500 rounded-lg px-2.5 py-1.5 text-xs text-white placeholder-gray-500 focus:outline-none transition-colors"
                />
              </div>
              <div>
                <label className="block text-[10px] font-semibold text-gray-300 mb-0.5">
                  Phone <span className="text-rose-400">*</span>
                </label>
                <input
                  type="tel"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="+1 (555) 000-0000"
                  required
                  className="w-full bg-[#131d33] border border-gray-700 focus:border-blue-500 rounded-lg px-2.5 py-1.5 text-xs text-white placeholder-gray-500 focus:outline-none transition-colors"
                />
              </div>
            </div>

            <div>
              <label className="block text-[10px] font-semibold text-gray-300 mb-0.5">
                Service Required
              </label>
              <select
                value={service}
                onChange={(e) => setService(e.target.value)}
                className="w-full bg-[#131d33] border border-gray-700 focus:border-blue-500 rounded-lg px-2.5 py-1.5 text-xs text-white focus:outline-none transition-colors"
              >
                {availableServices.map((svc) => (
                  <option key={svc} value={svc} className="bg-[#0b1222] text-white">
                    {svc}
                  </option>
                ))}
              </select>
            </div>
          </>
        )}

        <div className="grid grid-cols-2 gap-2">
          <div>
            <label className="block text-[10px] font-semibold text-gray-300 mb-0.5">
              Preferred Date <span className="text-rose-400">*</span>
            </label>
            <input
              type="date"
              min={minDateStr}
              value={date}
              onChange={(e) => {
                const newDate = e.target.value;
                setDate(newDate);
                if (newDate === minDateStr) {
                  const [curH, curM] = (time || '00:00').split(':').map(Number);
                  const curMins = (curH || 0) * 60 + (curM || 0);
                  if (curMins <= currentVisitorLocalMins) {
                    setTime(getNextAvailableSlot(visitorTimezone));
                  }
                }
              }}
              required
              className="w-full bg-[#131d33] border border-gray-700 focus:border-blue-500 rounded-lg px-2 py-1 text-xs text-white focus:outline-none transition-colors"
            />
          </div>
          <div>
            <label className="block text-[10px] font-semibold text-gray-300 mb-0.5">
              Time Slot <span className="text-rose-400">*</span>
              <span className="ml-1 text-[9px] font-normal text-blue-400">
                ({currentVisitorLocalTime ? `Now: ${currentVisitorLocalTime}` : ''})
              </span>
            </label>
            <select
              value={time}
              onChange={(e) => setTime(e.target.value)}
              className="w-full bg-[#131d33] border border-gray-700 focus:border-blue-500 rounded-lg px-2 py-1 text-xs text-white focus:outline-none transition-colors"
            >
              {TIME_SLOTS.map((slot) => {
                const [sH, sM] = slot.value.split(':').map(Number);
                const slotMins = sH * 60 + sM;
                const isPast = date === minDateStr && slotMins <= currentVisitorLocalMins;
                return (
                  <option
                    key={slot.value}
                    value={slot.value}
                    disabled={isPast}
                    className={isPast ? "bg-[#0b1222] text-gray-500 line-through" : "bg-[#0b1222] text-white"}
                  >
                    {slot.label}{isPast ? ' (Passed)' : ''}
                  </option>
                );
              })}
            </select>
          </div>
        </div>

        <div>
          <div className="flex items-center justify-between mb-0.5">
            <label className="text-[10px] font-semibold text-gray-300">
              Timezone (Auto-Detected from IP)
            </label>
            <span className="text-[9px] font-semibold text-emerald-400">
              {currentVisitorLocalTime ? `Local Time: ${currentVisitorLocalTime}` : ''}
            </span>
          </div>
          <select
            value={visitorTimezone}
            onChange={(e) => {
              const newTz = e.target.value;
              setVisitorTimezone(newTz);
              setTime(getNextAvailableSlot(newTz));
            }}
            className="w-full bg-[#131d33] border border-gray-700 focus:border-blue-500 rounded-lg px-2 py-1 text-xs text-white focus:outline-none transition-colors"
          >
            {!COMMON_TIMEZONES.some(t => t.value === visitorTimezone) && (
              <option value={visitorTimezone} className="bg-[#0b1222] text-white">
                {(visitorTimezone || 'America/New_York').replace(/_/g, ' ')} (Detected)
              </option>
            )}
            {COMMON_TIMEZONES.map((tz) => (
              <option key={tz.value} value={tz.value} className="bg-[#0b1222] text-white">
                {tz.label}
              </option>
            ))}
          </select>
        </div>

        <button
          type="submit"
          disabled={submitting || uploadingFile}
          className={`w-full mt-2 py-2 px-3 rounded-lg font-bold text-xs shadow-md transition-all flex items-center justify-center space-x-1.5 disabled:opacity-50 cursor-pointer hover:brightness-110 ${
            isPatchPromos
              ? 'bg-amber-400 hover:bg-amber-300 text-[#0e2b5c] font-extrabold tracking-wide uppercase'
              : ''
          }`}
          style={!isPatchPromos ? { backgroundColor: theme?.primary || '#2563eb', color: theme?.primaryText || '#ffffff' } : undefined}
        >
          {submitting ? (
            <span>{isPatchPromos ? 'Submitting Quote & Booking...' : 'Scheduling Consultation...'}</span>
          ) : isPatchPromos ? (
            <>
              <Sparkles className="w-3.5 h-3.5" />
              <span>GET FREE QUOTE &amp; BOOK</span>
            </>
          ) : (
            <>
              <Calendar className="w-3.5 h-3.5" />
              <span>Confirm Consultation Booking</span>
            </>
          )}
        </button>
      </form>
    </div>
  );
};
