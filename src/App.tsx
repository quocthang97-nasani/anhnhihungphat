import React, { useState, useEffect, useRef } from 'react';
import { WeddingConfig } from './types/wedding';
import { defaultWeddingConfig } from './data/defaultConfig';
import { InvitationCover } from './components/InvitationCover';
import { SaveTheDateHero } from './components/SaveTheDateHero';
import { FamilyDetails } from './components/FamilyDetails';
import { CouplePortraits } from './components/CouplePortraits';
import { VenueSection } from './components/VenueSection';
import { GallerySection } from './components/GallerySection';
import { RSVPSection } from './components/RSVPSection';
import { LoveStorySection } from './components/LoveStorySection';
import { BankingSection } from './components/BankingSection';
import { WishesSection } from './components/WishesSection';
import { ClosingSection } from './components/ClosingSection';
import { MusicPlayer, MusicPlayerHandle } from './components/MusicPlayer';
import { AutoScrollController } from './components/AutoScrollController';
import { AdminLogin } from './admin/AdminLogin';
import { AdminDashboard } from './admin/AdminDashboard';

function mergeWeddingConfig(stored: Partial<WeddingConfig> | null): WeddingConfig {
  if (!stored) return defaultWeddingConfig;
  return {
    ...defaultWeddingConfig,
    ...stored,
    couple: { ...defaultWeddingConfig.couple, ...(stored.couple || {}) },
    cover: { ...defaultWeddingConfig.cover, ...(stored.cover || {}) },
    hero: { ...defaultWeddingConfig.hero, ...(stored.hero || {}) },
    loveStory: {
      ...(defaultWeddingConfig.loveStory || { enabled: true, title: '', subtitle: '', items: [] }),
      ...(stored.loveStory || {}),
    },
    families: { ...defaultWeddingConfig.families, ...(stored.families || {}) },
    timeline: { ...defaultWeddingConfig.timeline, ...(stored.timeline || {}) },
    portraits: { ...defaultWeddingConfig.portraits, ...(stored.portraits || {}) },
    venue: { ...defaultWeddingConfig.venue, ...(stored.venue || {}) },
    countdown: { ...defaultWeddingConfig.countdown, ...(stored.countdown || {}) },
    calendar: { ...defaultWeddingConfig.calendar, ...(stored.calendar || {}) },
    gallery: { ...defaultWeddingConfig.gallery, ...(stored.gallery || {}) },
    rsvp: { ...defaultWeddingConfig.rsvp, ...(stored.rsvp || {}) },
    wishes: { ...defaultWeddingConfig.wishes, ...(stored.wishes || {}) },
    banking: {
      ...defaultWeddingConfig.banking,
      ...(stored.banking || {}),
      groom: { ...defaultWeddingConfig.banking.groom, ...(stored.banking?.groom || {}) },
      bride: { ...defaultWeddingConfig.banking.bride, ...(stored.banking?.bride || {}) },
    },
    closing: { ...defaultWeddingConfig.closing, ...(stored.closing || {}) },
    music: { ...defaultWeddingConfig.music, ...(stored.music || {}) },
    seo: { ...defaultWeddingConfig.seo, ...(stored.seo || {}) },
  };
}

function applySeoMeta(seo?: WeddingConfig['seo']) {
  if (!seo) return;
  if (seo.pageTitle) document.title = seo.pageTitle;
  const setMeta = (selector: string, content?: string) => {
    if (!content) return;
    const el = document.querySelector<HTMLMetaElement>(selector);
    if (el) el.content = content;
  };
  const description = seo.metaDescription || seo.socialDescription;
  const socialTitle = seo.socialTitle || seo.pageTitle;
  const socialDescription = seo.socialDescription || seo.metaDescription;
  setMeta('meta[name="description"]', description);
  setMeta('meta[property="og:title"]', socialTitle);
  setMeta('meta[property="og:description"]', socialDescription);
  setMeta('meta[property="og:image"]', seo.socialImageUrl);
  setMeta('meta[name="twitter:title"]', socialTitle);
  setMeta('meta[name="twitter:description"]', socialDescription);
  setMeta('meta[name="twitter:image"]', seo.socialImageUrl);
  const ogUrl = document.querySelector<HTMLMetaElement>('meta[property="og:url"]');
  if (ogUrl) ogUrl.content = window.location.origin + window.location.pathname;
}

export function App() {
  const [config, setConfig] = useState<WeddingConfig>(defaultWeddingConfig);
  const [loading, setLoading] = useState(true);
  const [isCoverOpen, setIsCoverOpen] = useState(false);
  const [isAdminPath, setIsAdminPath] = useState(false);
  const [adminToken, setAdminToken] = useState<string | null>(null);
  const [adminUsername, setAdminUsername] = useState<string>('admin');

  const musicPlayerRef = useRef<MusicPlayerHandle | null>(null);

  // Check URL path on mount and on popstate
  useEffect(() => {
    const checkRoute = () => {
      const path = window.location.pathname;
      if (path === '/admin' || path.startsWith('/admin/')) {
        setIsAdminPath(true);
      } else {
        setIsAdminPath(false);
      }
    };

    checkRoute();
    window.addEventListener('popstate', checkRoute);
    return () => window.removeEventListener('popstate', checkRoute);
  }, []);

  // Check existing admin session in localStorage
  useEffect(() => {
    const token = localStorage.getItem('wedding_admin_token');
    const user = localStorage.getItem('wedding_admin_user');
    if (token) {
      // Verify token
      fetch('/api/auth/me', {
        headers: { Authorization: `Bearer ${token}` },
      })
        .then((res) => res.json())
        .then((data) => {
          if (data.authenticated) {
            setAdminToken(token);
            if (user) setAdminUsername(user);
          } else {
            localStorage.removeItem('wedding_admin_token');
            localStorage.removeItem('wedding_admin_user');
            setAdminToken(null);
          }
        })
        .catch(() => {
          setAdminToken(null);
        });
    }
  }, []);

  // Fetch wedding configuration with instant localStorage hydration
  const loadConfig = async () => {
    // 1. Nạp ngay cache cục bộ nếu có để trang web hiển thị tức thì không chớp nháy
    try {
      const cached = localStorage.getItem('wedding_config_cached');
      if (cached) {
        const parsed = JSON.parse(cached);
        if (parsed.couple && parsed.cover) {
          const mergedCache = mergeWeddingConfig(parsed);
          setConfig(mergedCache);
          applySeoMeta(mergedCache.seo);
        }
      }
    } catch {}

    // 2. Tải bản cập nhật mới nhất từ máy chủ
    try {
      const res = await fetch('/api/config');
      if (res.ok) {
        const data = await res.json();
        const merged = mergeWeddingConfig(data);
        setConfig(merged);
        localStorage.setItem('wedding_config_cached', JSON.stringify(merged));
        applySeoMeta(merged.seo);
      }
    } catch (err) {
      console.warn('Could not load remote config, using defaults:', err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadConfig();
  }, []);

  // Ghi nhận lượt truy cập (Visits tracking) theo ngày / tháng / năm
  useEffect(() => {
    if (!isAdminPath) {
      const alreadyTracked = sessionStorage.getItem('wedding_visit_logged');
      if (!alreadyTracked) {
        sessionStorage.setItem('wedding_visit_logged', '1');
        const isMobile = /Mobi|Android|iPhone|iPad/i.test(navigator.userAgent);
        fetch('/api/analytics/visit', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            page: window.location.pathname || '/',
            device: isMobile ? 'mobile' : 'desktop',
          }),
        }).catch(() => {});
      }
    }
  }, [isAdminPath]);


  // Opening the invitation card
  const handleOpenInvitation = async () => {
    setIsCoverOpen(true);
    document.body.classList.remove('cover-is-open');

    // Trigger music playback from user click
    if (musicPlayerRef.current) {
      await musicPlayerRef.current.playMusic();
    }
  };

  // Lock body scroll while cover is closed
  useEffect(() => {
    if (!isAdminPath) {
      if (!isCoverOpen && config.cover.enabled) {
        document.body.classList.add('cover-is-open');
      } else {
        document.body.classList.remove('cover-is-open');
      }
    } else {
      document.body.classList.remove('cover-is-open');
    }
  }, [isCoverOpen, config.cover.enabled, isAdminPath]);

  // Navigate between public and admin
  const navigateTo = (path: string) => {
    window.history.pushState({}, '', path);
    if (path === '/admin') {
      setIsAdminPath(true);
    } else {
      setIsAdminPath(false);
      loadConfig(); // Reload any fresh edits
    }
  };

  // Logout handler
  const handleLogout = async () => {
    if (adminToken) {
      try {
        await fetch('/api/auth/logout', {
          method: 'POST',
          headers: { Authorization: `Bearer ${adminToken}` },
        });
      } catch {
        // Ignore
      }
    }
    localStorage.removeItem('wedding_admin_token');
    localStorage.removeItem('wedding_admin_user');
    setAdminToken(null);
  };

  // Admin Route View
  if (isAdminPath) {
    if (!adminToken) {
      return (
        <AdminLogin
          onLoginSuccess={(token, user) => {
            setAdminToken(token);
            setAdminUsername(user);
          }}
          onBackToInvitation={() => navigateTo('/')}
        />
      );
    }
    return (
      <AdminDashboard
        token={adminToken}
        username={adminUsername}
        onLogout={handleLogout}
        onViewPublic={() => navigateTo('/')}
      />
    );
  }

  // Public Wedding Invitation View
  return (
    <div className="relative min-h-screen">
      {/* Background Music Player */}
      <MusicPlayer ref={musicPlayerRef} config={config} />

      {/* Auto-scroll gently after opening the invitation; pauses on user touch/scroll */}
      <AutoScrollController
        active={isCoverOpen || !config.cover.enabled}
        speedPxPerSec={42}
        pauseDurationMs={4000}
        initialDelayMs={1200}
      />

      {/* Opening Invitation Card */}
      {config.cover.enabled && (
        <InvitationCover
          config={config}
          isOpen={isCoverOpen}
          onOpen={handleOpenInvitation}
        />
      )}

      {/* Long-form Invitation Page */}
      <main className="invitation">
        {/* Section 1: Hero */}
        <SaveTheDateHero config={config} />

        {/* Section 1.5: Love Story (fills empty space with milestone memories) */}
        <LoveStorySection config={config} />

        {/* Section 2: Family details & timeline */}
        <FamilyDetails config={config} />

        {/* Section 3: Couple Portraits */}
        <CouplePortraits config={config} />

        {/* Section 4: Venue & Maps & Countdown & Calendar */}
        <VenueSection config={config} />

        {/* Section 5: Gallery */}
        <GallerySection config={config} />

        {/* Section 6: RSVP */}
        <RSVPSection config={config} />

        {/* Section 7: Wishes */}
        <WishesSection config={config} />

        {/* Section 8: Banking QR & Gift Box */}
        <BankingSection config={config} />

        {/* Section 9: Closing */}
        <ClosingSection config={config} />
      </main>
    </div>
  );
}

export default App;
