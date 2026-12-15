export interface WeddingConfig {
  couple: {
    ceremonyType?: 'vu_quy' | 'dinh_hon';
    groomDisplayName: string;
    brideDisplayName: string;
    groomFullName: string;
    brideFullName: string;
    weddingDate: string; // YYYY-MM-DD
    weddingTime: string; // HH:mm
    timezone: string;
  };
  cover: {
    enabled: boolean;
    topFlapLabel?: string;
    invitationLabel: string;
    guestGreetingLabel?: string;
    guestGreeting: string;
    invitationMessage: string;
    coverButtonText: string;
    coverHintText?: string;
    dragonPhoenixUrl: string;
    sealText: string;
  };
  hero: {
    enabled: boolean;
    toplineLabel: string;
    ceremonyLabel: string;
    sealText?: string;
    blessingQuote: string;
    floralImageUrl: string;
    dragonImageUrl: string;
  };
  loveStory?: {
    enabled: boolean;
    kicker?: string;
    title: string;
    subtitle: string;
    items: Array<{
      id: string;
      year: string;
      title: string;
      description: string;
      imageUrl?: string;
    }>;
  };
  families: {
    enabled: boolean;
    topBadge?: string;
    heading: string;
    invitationSubtitle: string;
    guestName: string;
    sectionTitle: string;
    representativeLabel?: string;
    groomFamilyHeading: string;
    groomParents: string[];
    groomAddress: string;
    brideFamilyHeading: string;
    brideParents: string[];
    brideAddress: string;
    dividerText?: string;
    ceremonyKicker?: string;
    ceremonyTitle: string;
    dayOfWeek: string;
    timeDescription: string;
    lunarDate: string;
    detailsDragonUrl?: string;
    detailsFloralTopUrl?: string;
    detailsFloralBottomUrl?: string;
  };
  timeline: {
    enabled: boolean;
    title: string;
    events: Array<{
      id: string;
      time: string;
      title: string;
      description?: string;
      enabled: boolean;
    }>;
  };
  portraits: {
    enabled: boolean;
    groomImageUrl: string;
    brideImageUrl: string;
    groomAlt?: string;
    brideAlt?: string;
    floralImageUrl?: string;
    verse: string;
  };
  venue: {
    enabled: boolean;
    heading: string;
    venueName: string;
    venueAddress: string;
    mapCardTitle?: string;
    mapBadgeText?: string;
    directionsButtonText?: string;
    directionsUrl: string;
    mapEmbedUrl: string;
    couplePortraitUrl: string;
  };
  countdown: {
    enabled: boolean;
    completedMessage: string;
  };
  calendar: {
    enabled: boolean;
  };
  gallery: {
    enabled: boolean;
    heading?: string;
    backdropUrl: string;
    items: Array<{
      id: string;
      url: string;
      alt: string;
      caption?: string;
      enabled: boolean;
    }>;
  };
  rsvp: {
    enabled: boolean;
    kicker?: string;
    title: string;
    description: string;
    infoCardTitle?: string;
    photoUrl?: string;
    photoCaption?: string;
    formTitle?: string;
    buttonText: string;
    groomSideLabel?: string;
    brideSideLabel?: string;
    mutualSideLabel?: string;
    quickWishes?: string[];
    allowDietary: boolean;
    allowGuestCount: boolean;
    thankYouTitle?: string;
    thankYouMessage?: string;
    notes?: string[];
  };
  wishes: {
    enabled: boolean;
    title: string;
    subtitle?: string;
    buttonText?: string;
    bookTitle?: string;
    modalKicker?: string;
    modalTitle?: string;
    requireApproval: boolean;
  };
  banking: {
    enabled: boolean;
    title: string;
    subtitle: string;
    cardBadge?: string;
    groom: {
      enabled: boolean;
      bankName: string;
      accountNumber: string;
      accountHolder: string;
      qrImageUrl: string;
    };
    bride: {
      enabled: boolean;
      bankName: string;
      accountNumber: string;
      accountHolder: string;
      qrImageUrl: string;
    };
  };
  closing: {
    enabled: boolean;
    portraitUrl: string;
    quote: string;
    hostName: string;
    hostSubtitle: string;
    closingInvitation: string;
  };
  music: {
    enabled: boolean;
    audioUrl: string;
    volume: number;
    loop: boolean;
  };
  seo: {
    pageTitle: string;
    metaDescription: string;
    socialTitle: string;
    socialDescription: string;
    socialImageUrl: string;
  };
}

export interface RSVPSubmission {
  id: string;
  guestName: string;
  phone?: string;
  attending: 'attending' | 'not_attending';
  guestCount: number;
  side: 'groom' | 'bride' | 'mutual';
  message?: string;
  dietary?: string;
  createdAt: string;
}

export interface WeddingWish {
  id: string;
  senderName: string;
  message: string;
  status: 'pending' | 'approved' | 'hidden';
  createdAt: string;
}

export interface AdminStats {
  totalRsvp: number;
  attendingCount: number;
  notAttendingCount: number;
  totalGuests: number;
  pendingWishes: number;
  approvedWishes: number;
  totalVisits?: number;
  todayVisits?: number;
  thisMonthVisits?: number;
  thisYearVisits?: number;
  lastUpdated: string;
}

export interface VisitRecord {
  id: string;
  timestamp: string;
  date: string; // YYYY-MM-DD
  month: string; // YYYY-MM
  year: string; // YYYY
  page?: string;
  device?: string;
}

export interface VisitDataStore {
  totalVisits: number;
  byDate: Record<string, number>;
  byMonth: Record<string, number>;
  byYear: Record<string, number>;
  recentVisits: VisitRecord[];
}

export interface VisitAnalyticsSummary {
  totalVisits: number;
  todayVisits: number;
  thisMonthVisits: number;
  thisYearVisits: number;
  byDate: Array<{ date: string; count: number }>;
  byMonth: Array<{ month: string; count: number }>;
  byYear: Array<{ year: string; count: number }>;
  recentVisits: VisitRecord[];
}

export interface StorageStatusInfo {
  isVercel: boolean;
  files: string;
  json: string;
  hasRedis: boolean;
  hasBlob: boolean;
  hasGitHub: boolean;
  githubRepo: string;
  jsonBackend: string;
  filesBackend: string;
}
