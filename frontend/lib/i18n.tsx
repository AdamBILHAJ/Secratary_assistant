"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useSyncExternalStore,
  type ReactNode,
} from "react";

export type Language = "en" | "fr" | "ar";

export const LANGUAGES: Array<{ code: Language; short: string; name: string }> = [
  { code: "en", short: "EN", name: "English" },
  { code: "fr", short: "FR", name: "Français" },
  { code: "ar", short: "AR", name: "العربية" },
];

const LANGUAGE_STORAGE_KEY = "shift-language";

type HelpSection = {
  id: "schedule" | "documents" | "timetable" | "account";
  title: string;
  summary: string;
  steps: string[];
  examples: string[];
};

type Dictionary = {
  shell: {
    brandSubtitle: string;
    department: string;
    checkingSession: string;
    workspaceSections: string;
    language: string;
    signOut: string;
    administrator: string;
    member: string;
    details: string;
    close: string;
  };
  status: {
    checking: string;
    online: string;
    degraded: string;
    offline: string;
    api: string;
    database: string;
    databaseResponse: string;
    lastChecked: string;
    responding: string;
    unavailable: string;
    connected: string;
    checkingNow: string;
    refresh: string;
    error: string;
  };
  nav: {
    schedule: string;
    documents: string;
    timetable: string;
    help: string;
    admin: string;
    scheduleTitle: string;
    scheduleDescription: string;
    documentsTitle: string;
    documentsDescription: string;
    timetableTitle: string;
    timetableDescription: string;
    helpTitle: string;
    helpDescription: string;
    adminTitle: string;
    adminDescription: string;
  };
  auth: {
    secureAccess: string;
    welcome: string;
    intro: string;
    accountAccess: string;
    signInTab: string;
    signUpTab: string;
    identity: string;
    identityPlaceholder: string;
    adminHint: string;
    password: string;
    passwordPlaceholder: string;
    signIn: string;
    signingIn: string;
    fullName: string;
    fullNamePlaceholder: string;
    username: string;
    usernamePlaceholder: string;
    email: string;
    emailPlaceholder: string;
    passwordHint: string;
    requestAccess: string;
    submitting: string;
    signInError: string;
    signUpError: string;
    signUpUsernameTaken: string;
    signUpUsernamePending: string;
    signUpUsernameRejected: string;
    signUpEmailTaken: string;
    signUpEmailPending: string;
    signUpEmailRejected: string;
    noticeEmailSent: string;
    noticePending: string;
    pendingFooter: string;
  };
  schedule: {
    examples: Array<{ label: string; prompt: string }>;
    actions: Record<string, string>;
    available: string;
    occupied: string;
    answerLabel: string;
    filters: Record<string, string>;
    routingNotes: Record<string, string>;
    askTitle: string;
    askDescription: string;
    tryLabel: string;
    questionLabel: string;
    questionHint: string;
    questionPlaceholder: string;
    promptError: string;
    optionalDetails: string;
    detailsHint: string;
    room: string;
    day: string;
    time: string;
    week: string;
    group: string;
    roomPlaceholder: string;
    dayPlaceholder: string;
    timePlaceholder: string;
    weekPlaceholder: string;
    groupPlaceholder: string;
    checking: string;
    askButton: string;
    shortcut: string;
    noAnswerTitle: string;
    noAnswerDescription: string;
    updating: string;
    freeRooms: string;
    noFreeTitle: string;
    noFreeDescription: string;
    conflicts: string;
    showFewerConflicts: string;
    showAllConflicts: (count: number) => string;
    matchingRows: string;
    noMatchingRows: string;
    showFewerRows: string;
    showAllRows: (count: number) => string;
    session: string;
    error: string;
  };
  word: {
    examples: Array<{ label: string; prompt: string }>;
    describeTitle: string;
    describeDescription: string;
    tryLabel: string;
    contentLabel: string;
    contentHint: string;
    contentPlaceholder: string;
    promptError: string;
    classLabel: string;
    optional: string;
    classPlaceholder: string;
    classHint: string;
    styleLabel: string;
    styleAuto: string;
    styleLoading: string;
    styleNone: string;
    styleHintLoading: string;
    styleHintUnavailable: string;
    styleHintEmpty: string;
    styleHintReady: (count: number) => string;
    formatLabel: string;
    formatWord: string;
    formatPptx: string;
    formatExcel: string;
    formatHint: string;
    blueprintUploadLabel: string;
    blueprintUploadHint: string;
    blueprintUploadButton: string;
    blueprintUploading: string;
    blueprintUploaded: (name: string) => string;
    blueprintUploadError: string;
    blueprintInvalidType: string;
    blueprintDelete: string;
    blueprintDeleting: string;
    blueprintDeleted: string;
    blueprintDeleteError: string;
    blueprintBundledHint: string;
    retry: string;
    tryAgain: string;
    generating: string;
    generate: string;
    originalHint: string;
    screenReaderGenerating: string;
    ready: string;
    whatChanged: string;
    download: string;
    genericError: string;
  };
  sync: {
    snapshotTitle: string;
    snapshotDescription: string;
    refresh: string;
    classes: string;
    rooms: string;
    sessions: string;
    activeWeek: string;
    cacheReady: string;
    cacheInvalid: string;
    cacheMissing: string;
    versionLabel: string;
    lastSynced: string;
    notSynced: string;
    weekStart: string;
    sourceFile: string;
    noTimetableTitle: string;
    noTimetableDescription: string;
    uploadTitle: string;
    upToDate: string;
    needsSync: string;
    working: string;
    uploadDescription: string;
    fileLabel: string;
    noFile: string;
    replaceLabel: string;
    replaceHint: string;
    uploading: string;
    uploadButton: string;
    tempHint: string;
    syncComplete: string;
    resultLine: (
      sessions: number,
      classes: number,
      rooms: number,
      week: string,
      mode: string,
    ) => string;
    cacheLine: (status: string, version: number | null) => string;
    modeReplace: string;
    modeMerge: string;
    announceLoading: string;
    announceUploading: string;
    announceComplete: string;
    warningsNotice: string;
    loadError: string;
    chooseFileError: string;
    pdfError: string;
    syncError: string;
    retry: string;
  };
  help: {
    title: string;
    intro: string;
    stepsLabel: string;
    examplesLabel: string;
    sections: HelpSection[];
  };
};

const en: Dictionary = {
  shell: {
    brandSubtitle: "Smart Hub for ISET Facilities & Timetables",
    department: "ISET Radès — IT Department",
    checkingSession: "Checking your session…",
    workspaceSections: "Workspace sections",
    language: "Language",
    signOut: "Sign out",
    administrator: "Administrator",
    member: "Member",
    details: "Details",
    close: "Close",
  },
  status: {
    checking: "Checking services",
    online: "Services ready",
    degraded: "Database unavailable",
    offline: "Services unavailable",
    api: "Service",
    database: "Database",
    databaseResponse: "Database response",
    lastChecked: "Last checked",
    responding: "Responding",
    unavailable: "Unavailable",
    connected: "Connected",
    checkingNow: "Checking…",
    refresh: "Refresh status",
    error: "The service did not answer. Try again in a moment.",
  },
  nav: {
    schedule: "Schedule",
    documents: "Documents",
    timetable: "Timetable",
    help: "Help",
    admin: "Admin",
    scheduleTitle: "Find a room or class",
    scheduleDescription:
      "Ask a question in everyday words and see the answer from the current timetable.",
    documentsTitle: "Create a Word document",
    documentsDescription:
      "Describe what you need, choose a style if you want, and download the finished file.",
    timetableTitle: "Update the timetable",
    timetableDescription:
      "Upload the new PDF so room and class searches use the latest timetable.",
    helpTitle: "How to use SHIFT",
    helpDescription: "Short guides for everyday tasks. No technical setup needed.",
    adminTitle: "Admin",
    adminDescription: "Technical service status and maintenance.",
  },
  auth: {
    secureAccess: "Secure access",
    welcome: "Welcome",
    intro: "Sign in to SHIFT to check schedules, prepare documents, and update the timetable.",
    accountAccess: "Account access",
    signInTab: "Sign in",
    signUpTab: "Request access",
    identity: "Username or email",
    identityPlaceholder: "Your username or email",
    adminHint: "For the setup account, use volk.",
    password: "Password",
    passwordPlaceholder: "Enter your password",
    signIn: "Sign in",
    signingIn: "Signing in…",
    fullName: "Full name",
    fullNamePlaceholder: "Your full name",
    username: "Username",
    usernamePlaceholder: "Choose a username",
    email: "Email",
    emailPlaceholder: "name@example.com",
    passwordHint: "At least 8 characters",
    requestAccess: "Send request",
    submitting: "Sending…",
    signInError: "We could not sign you in. Check your details and try again.",
    signUpError: "We could not send your request. Try again.",
    signUpUsernameTaken: "This username is already registered.",
    signUpUsernamePending:
      "This username is already awaiting administrator approval.",
    signUpUsernameRejected:
      "This username belongs to a rejected account. Contact the administrator.",
    signUpEmailTaken: "This email is already registered.",
    signUpEmailPending:
      "This email is already awaiting administrator approval.",
    signUpEmailRejected:
      "This email belongs to a rejected account. Contact the administrator.",
    noticeEmailSent: "Request sent. An administrator will review it soon.",
    noticePending: "Request sent. You can sign in after it is approved.",
    pendingFooter: "New accounts are reviewed by an administrator before they can sign in.",
  },
  schedule: {
    examples: [
      { label: "Check a room", prompt: "Is room C9 free on Monday from 10:15 to 11:45?" },
      { label: "Find a free room", prompt: "Which rooms are free on Tuesday from 08:30 to 10:00 in Q1?" },
      { label: "Ask about a class", prompt: "Which subjects does Mr. Dupont teach in Q2?" },
      { label: "Ask about the timetable", prompt: "What classes are on Wednesday afternoon for group L1-TI-1?" },
    ],
    actions: {
      check_room_availability: "Room check",
      find_available_rooms: "Free rooms",
      query_schedule: "Timetable question",
    },
    available: "Free",
    occupied: "Busy",
    answerLabel: "Answer",
    filters: {
      room: "Room",
      day: "Day",
      date: "Date",
      time_slot: "Time",
      week_badge: "Week",
      group: "Group",
      class_name: "Class",
      teacher: "Teacher",
      subject: "Subject",
      active_week: "Current week",
    },
    routingNotes: {
      "Room check had no room; searched available rooms instead.":
        "No room name was found, so we searched for free rooms instead.",
      "Room check had no room; answered as a general schedule query.":
        "No room name was found, so we answered using the timetable.",
    },
    askTitle: "Ask a question",
    askDescription: "Write your question in plain words. Add details below only if they help.",
    tryLabel: "Try",
    questionLabel: "Your question",
    questionHint: "Ask about a room, a class, a teacher, or a free time.",
    questionPlaceholder: "Example: Is room C9 free on Monday from 10:15 to 11:45?",
    promptError: "Write a question about a room or the timetable.",
    optionalDetails: "Optional details",
    detailsHint: "We add these details to your question.",
    room: "Room",
    day: "Day",
    time: "Time",
    week: "Week",
    group: "Group",
    roomPlaceholder: "C9",
    dayPlaceholder: "Monday or lundi",
    timePlaceholder: "10:15–11:45",
    weekPlaceholder: "Q1 / Q2",
    groupPlaceholder: "G1",
    checking: "Checking…",
    askButton: "Find answer",
    shortcut: "or Ctrl + Enter to ask",
    noAnswerTitle: "No answer yet",
    noAnswerDescription: "Ask a question above or choose an example to begin.",
    updating: "Updating answer…",
    freeRooms: "Free rooms",
    noFreeTitle: "No free rooms found",
    noFreeDescription: "Try another time or another week.",
    conflicts: "Clashes",
    showFewerConflicts: "Show fewer clashes",
    showAllConflicts: (count) => `Show all ${count} clashes`,
    matchingRows: "Matching timetable entries",
    noMatchingRows: "No timetable entries matched this question.",
    showFewerRows: "Show fewer entries",
    showAllRows: (count) => `Show all ${count} entries`,
    session: "Class session",
    error: "We could not answer that question. Try again.",
  },
  word: {
    examples: [
      { label: "Update a document", prompt: "Use the current Liste des Besoins style and change the date to today." },
      { label: "Change a needs list", prompt: "Add 10 HDMI cables and remove tape from the Liste des Besoins, dated 22/11/2026." },
      { label: "Write a short note", prompt: "Write a short note about lab maintenance with an introduction and next steps." },
      { label: "Prepare a class timetable", prompt: "Prepare a class timetable with a clear schedule and a notes section." },
    ],
    describeTitle: "Describe the document",
    describeDescription: "Tell us what you need. Choose an existing style if you want, or start with a blank page.",
    tryLabel: "Try",
    contentLabel: "What should the document say?",
    contentHint: "Include who it is for, the main points, and any dates or names.",
    contentPlaceholder: "Example: Use the Liste des Besoins style, change the date to today, and add 10 HDMI cables.",
    promptError: "Describe the document you need.",
    classLabel: "Class",
    optional: "optional",
    classPlaceholder: "e.g. L1-TI-1",
    classHint: "Adds the class timetable when available.",
    styleLabel: "Document style",
    styleAuto: "Automatic (choose a style or start fresh)",
    styleLoading: "Loading styles…",
    styleNone: "No styles available — a new document will be created",
    styleHintLoading: "Loading styles…",
    styleHintUnavailable: "Styles are unavailable. A new document can still be created.",
    styleHintEmpty: "No saved styles found. A new document will be created.",
    styleHintReady: (count) => `${count} style${count === 1 ? "" : "s"} available.`,
    formatLabel: "Document type",
    formatWord: "Word (.docx)",
    formatPptx: "PowerPoint (.pptx)",
    formatExcel: "Excel (.xlsx)",
    formatHint: "Word can use a saved style. PowerPoint and Excel create a new file.",
    blueprintUploadLabel: "Add a saved style",
    blueprintUploadHint: "Upload a .docx, .pptx or .xlsx file. It is stored safely and available to everyone.",
    blueprintUploadButton: "Upload file",
    blueprintUploading: "Uploading…",
    blueprintUploaded: (name) => `“${name}” was saved.`,
    blueprintUploadError: "We could not save that file. Try again.",
    blueprintInvalidType: "Choose a .docx, .pptx or .xlsx file.",
    blueprintDelete: "Delete",
    blueprintDeleting: "Deleting…",
    blueprintDeleted: "Saved style deleted.",
    blueprintDeleteError: "We could not delete that style. Try again.",
    blueprintBundledHint: "Built-in styles cannot be deleted.",
    retry: "Try again",
    tryAgain: "Try again",
    generating: "Preparing document…",
    generate: "Create document",
    originalHint: "Saved styles are never changed.",
    screenReaderGenerating: "Preparing your document.",
    ready: "Document ready",
    whatChanged: "What changed",
    download: "Download file",
    genericError: "We could not create the document. Try again.",
  },
  sync: {
    snapshotTitle: "Current timetable",
    snapshotDescription: "Searches use the timetable uploaded here. Q1 and Q2 change every week starting Monday 7 September 2026.",
    refresh: "Refresh status",
    classes: "Classes",
    rooms: "Rooms",
    sessions: "Class sessions",
    activeWeek: "Current week",
    cacheReady: "Timetable ready",
    cacheInvalid: "Timetable needs attention",
    cacheMissing: "No timetable yet",
    versionLabel: "Update number",
    lastSynced: "Last updated",
    notSynced: "Not updated yet",
    weekStart: "First week",
    sourceFile: "File name",
    noTimetableTitle: "No timetable yet",
    noTimetableDescription: "Upload the timetable PDF to make rooms and classes searchable.",
    uploadTitle: "Upload a new timetable PDF",
    upToDate: "Up to date",
    needsSync: "Needs update",
    working: "Working…",
    uploadDescription: "Choose the class timetable PDF. We will read it and make it available for searches.",
    fileLabel: "Timetable PDF",
    noFile: "No file chosen. PDF up to 25 MB.",
    replaceLabel: "Replace the old timetable",
    replaceHint: "Use this when the PDF contains the complete timetable. Otherwise, we keep the other weeks.",
    uploading: "Uploading…",
    uploadButton: "Upload timetable",
    tempHint: "Your file is removed after we read it.",
    syncComplete: "Timetable updated",
    resultLine: (sessions, classes, rooms, week, mode) =>
      `${sessions.toLocaleString()} class sessions · ${classes.toLocaleString()} classes · ${rooms.toLocaleString()} rooms · ${week} · ${mode} mode`,
    cacheLine: (status, version) => `Timetable ${status.toLowerCase()}${version !== null ? ` · update ${version}` : ""}`,
    modeReplace: "replace",
    modeMerge: "merge",
    announceLoading: "Loading timetable status.",
    announceUploading: "Uploading your PDF.",
    announceComplete: "Timetable updated successfully.",
    warningsNotice:
      "Some parts of the timetable need a second look. Ask the administrator if you need details.",
    loadError: "We could not load the timetable status. Try again.",
    chooseFileError: "Choose a timetable PDF first.",
    pdfError: "The file must be a PDF.",
    syncError: "We could not update the timetable. Try again.",
    retry: "Try again",
  },
  help: {
    title: "How to use SHIFT",
    intro: "Four short guides for everyday work. Pick the task you need.",
    stepsLabel: "Steps",
    examplesLabel: "Ready-to-use examples",
    sections: [
      {
        id: "schedule",
        title: "Room & timetable search",
        summary: "Check if a room is free or find classes without knowing any commands.",
        steps: [
          "Open Schedule from the top menu.",
          "Write your question in plain words, then choose Find answer.",
          "Add a room, day, time, week, or group only when it helps.",
          "Read the answer and the matching timetable entries below.",
        ],
        examples: [
          "Is room C9 free on Monday from 10:15 to 11:45?",
          "Which rooms are free on Tuesday from 08:30 to 10:00 in Q1?",
          "What classes are on Wednesday afternoon for group L1-TI-1?",
        ],
      },
      {
        id: "documents",
        title: "Document generator",
        summary: "Create a Word, PowerPoint or Excel file from a short description or a saved style.",
        steps: [
          "Open Documents from the top menu.",
          "Choose Word, PowerPoint or Excel.",
          "Describe what the document should say, including names and dates.",
          "Pick a saved Word style, or upload a .docx, .pptx or .xlsx file.",
          "Choose Create document, then Download file.",
        ],
        examples: [
          "Use the current Liste des Besoins style and change the date to today.",
          "Add 10 HDMI cables to the needs list dated 22/11/2026.",
          "Write a short note about lab maintenance with next steps.",
        ],
      },
      {
        id: "timetable",
        title: "Timetable PDF update",
        summary: "Replace the timetable used by searches when a new PDF is published.",
        steps: [
          "Open Timetable from the top menu.",
          "Choose Upload a new timetable PDF and pick the PDF file.",
          "Tick Replace the old timetable only if this PDF is the full timetable.",
          "Choose Upload timetable and wait for Timetable updated.",
        ],
        examples: [
          "Upload the Q1 timetable PDF exported from the planning tool.",
          "Upload the full-year PDF and tick Replace the old timetable.",
        ],
      },
      {
        id: "account",
        title: "Account access",
        summary: "Sign in, request access, or leave the workspace safely.",
        steps: [
          "Use your username or email and your password on the sign-in screen.",
          "If you need an account, open Request access and fill in your details.",
          "Wait for an administrator to approve the request before signing in.",
          "Choose Sign out when you finish, especially on a shared computer.",
        ],
        examples: [
          "The setup account is volk.",
          "New accounts are reviewed by an administrator before they can sign in.",
        ],
      },
    ],
  },
};

const fr: Dictionary = {
  shell: {
    brandSubtitle: "Smart Hub for ISET Facilities & Timetables",
    department: "ISET Radès — Service informatique",
    checkingSession: "Vérification de votre session…",
    workspaceSections: "Sections de l’espace",
    language: "Langue",
    signOut: "Se déconnecter",
    administrator: "Administrateur",
    member: "Membre",
    details: "Détails",
    close: "Fermer",
  },
  status: {
    checking: "Vérification des services",
    online: "Services prêts",
    degraded: "Base de données indisponible",
    offline: "Services indisponibles",
    api: "Service",
    database: "Base de données",
    databaseResponse: "Réponse de la base",
    lastChecked: "Dernière vérification",
    responding: "Répond",
    unavailable: "Indisponible",
    connected: "Connectée",
    checkingNow: "Vérification…",
    refresh: "Actualiser l’état",
    error: "Le service n’a pas répondu. Réessayez dans un instant.",
  },
  nav: {
    schedule: "Horaires",
    documents: "Documents",
    timetable: "Emploi du temps",
    help: "Aide",
    admin: "Admin",
    scheduleTitle: "Trouver une salle ou un cours",
    scheduleDescription: "Posez votre question en mots simples et consultez la réponse à partir de l’emploi du temps actuel.",
    documentsTitle: "Créer un document Word",
    documentsDescription: "Décrivez votre besoin, choisissez un style si vous le souhaitez, puis téléchargez le fichier.",
    timetableTitle: "Mettre à jour l’emploi du temps",
    timetableDescription: "Déposez le nouveau PDF pour que les recherches utilisent le dernier emploi du temps.",
    helpTitle: "Comment utiliser SHIFT",
    helpDescription: "De courts guides pour les tâches courantes. Aucune configuration technique.",
    adminTitle: "Admin",
    adminDescription: "État technique du service et maintenance.",
  },
  auth: {
    secureAccess: "Accès sécurisé",
    welcome: "Bienvenue",
    intro: "Connectez-vous à SHIFT pour consulter les horaires, préparer des documents et mettre à jour l’emploi du temps.",
    accountAccess: "Accès au compte",
    signInTab: "Connexion",
    signUpTab: "Demander un accès",
    identity: "Nom d’utilisateur ou e-mail",
    identityPlaceholder: "Votre nom d’utilisateur ou e-mail",
    adminHint: "Pour le compte de configuration, utilisez volk.",
    password: "Mot de passe",
    passwordPlaceholder: "Saisissez votre mot de passe",
    signIn: "Se connecter",
    signingIn: "Connexion…",
    fullName: "Nom complet",
    fullNamePlaceholder: "Votre nom complet",
    username: "Nom d’utilisateur",
    usernamePlaceholder: "Choisissez un nom d’utilisateur",
    email: "E-mail",
    emailPlaceholder: "nom@exemple.com",
    passwordHint: "Au moins 8 caractères",
    requestAccess: "Envoyer la demande",
    submitting: "Envoi…",
    signInError: "Connexion impossible. Vérifiez vos informations et réessayez.",
    signUpError: "La demande n’a pas pu être envoyée. Réessayez.",
    signUpUsernameTaken: "Ce nom d’utilisateur est déjà enregistré.",
    signUpUsernamePending:
      "Ce nom d’utilisateur est déjà en attente d’approbation par un administrateur.",
    signUpUsernameRejected:
      "Ce nom d’utilisateur appartient à un compte refusé. Contactez l’administrateur.",
    signUpEmailTaken: "Cet e-mail est déjà enregistré.",
    signUpEmailPending:
      "Cet e-mail est déjà en attente d’approbation par un administrateur.",
    signUpEmailRejected:
      "Cet e-mail appartient à un compte refusé. Contactez l’administrateur.",
    noticeEmailSent: "Demande envoyée. Un administrateur va l’examiner prochainement.",
    noticePending: "Demande envoyée. Vous pourrez vous connecter après approbation.",
    pendingFooter: "Les nouveaux comptes sont examinés par un administrateur avant la connexion.",
  },
  schedule: {
    examples: [
      { label: "Vérifier une salle", prompt: "La salle C9 est-elle libre le lundi de 10 h 15 à 11 h 45 ?" },
      { label: "Trouver une salle libre", prompt: "Quelles salles sont libres le mardi de 8 h 30 à 10 h en Q1 ?" },
      { label: "Interroger sur un cours", prompt: "Quelles matières M. Dupont enseigne-t-il en Q2 ?" },
      { label: "Interroger sur l’horaire", prompt: "Quels cours sont prévus le mercredi après-midi pour le groupe L1-TI-1 ?" },
    ],
    actions: {
      check_room_availability: "Vérification de salle",
      find_available_rooms: "Salles libres",
      query_schedule: "Question sur l’horaire",
    },
    available: "Libre",
    occupied: "Occupée",
    answerLabel: "Réponse",
    filters: {
      room: "Salle",
      day: "Jour",
      date: "Date",
      time_slot: "Heure",
      week_badge: "Semaine",
      group: "Groupe",
      class_name: "Classe",
      teacher: "Enseignant",
      subject: "Matière",
      active_week: "Semaine en cours",
    },
    routingNotes: {
      "Room check had no room; searched available rooms instead.":
        "Aucune salle n’a été précisée ; nous avons recherché les salles libres.",
      "Room check had no room; answered as a general schedule query.":
        "Aucune salle n’a été précisée ; la réponse vient de l’horaire.",
    },
    askTitle: "Poser une question",
    askDescription: "Écrivez votre question en mots simples. Ajoutez des détails ci-dessous seulement si cela aide.",
    tryLabel: "Essayer",
    questionLabel: "Votre question",
    questionHint: "Demandez une salle, un cours, un enseignant ou un créneau libre.",
    questionPlaceholder: "Exemple : la salle C9 est-elle libre le lundi de 10 h 15 à 11 h 45 ?",
    promptError: "Écrivez une question sur une salle ou l’horaire.",
    optionalDetails: "Détails facultatifs",
    detailsHint: "Ces détails sont ajoutés à votre question.",
    room: "Salle",
    day: "Jour",
    time: "Heure",
    week: "Semaine",
    group: "Groupe",
    roomPlaceholder: "C9",
    dayPlaceholder: "lundi ou Monday",
    timePlaceholder: "10:15–11:45",
    weekPlaceholder: "Q1 / Q2",
    groupPlaceholder: "G1",
    checking: "Vérification…",
    askButton: "Obtenir la réponse",
    shortcut: "ou Ctrl + Entrée pour interroger",
    noAnswerTitle: "Pas encore de réponse",
    noAnswerDescription: "Posez une question ci-dessus ou choisissez un exemple pour commencer.",
    updating: "Mise à jour de la réponse…",
    freeRooms: "Salles libres",
    noFreeTitle: "Aucune salle libre trouvée",
    noFreeDescription: "Essayez un autre créneau ou une autre semaine.",
    conflicts: "Conflits",
    showFewerConflicts: "Afficher moins de conflits",
    showAllConflicts: (count) => `Afficher les ${count} conflits`,
    matchingRows: "Lignes d’horaire correspondantes",
    noMatchingRows: "Aucune ligne d’horaire ne correspond à cette question.",
    showFewerRows: "Afficher moins de lignes",
    showAllRows: (count) => `Afficher les ${count} lignes`,
    session: "Séance de cours",
    error: "La réponse n’a pas pu être trouvée. Réessayez.",
  },
  word: {
    examples: [
      { label: "Mettre à jour un document", prompt: "Utilisez le style Liste des Besoins actuel et mettez la date à aujourd’hui." },
      { label: "Modifier une liste de besoins", prompt: "Ajoutez 10 câbles HDMI et retirez le scotch de la Liste des Besoins datée du 22/11/2026." },
      { label: "Rédiger une courte note", prompt: "Rédigez une courte note sur l’entretien du laboratoire avec une introduction et les étapes suivantes." },
      { label: "Préparer un horaire de classe", prompt: "Préparez un horaire de classe avec un emploi du temps clair et une section de notes." },
    ],
    describeTitle: "Décrire le document",
    describeDescription: "Indiquez ce dont vous avez besoin. Choisissez un style existant ou partez d’une page blanche.",
    tryLabel: "Essayer",
    contentLabel: "Que doit contenir le document ?",
    contentHint: "Indiquez le destinataire, les points clés et les dates ou noms utiles.",
    contentPlaceholder: "Exemple : utilisez le style Liste des Besoins, mettez la date à aujourd’hui et ajoutez 10 câbles HDMI.",
    promptError: "Décrivez le document dont vous avez besoin.",
    classLabel: "Classe",
    optional: "facultatif",
    classPlaceholder: "ex. L1-TI-1",
    classHint: "Ajoute l’horaire de la classe lorsqu’il est disponible.",
    styleLabel: "Style du document",
    styleAuto: "Automatique (choisir un style ou partir de zéro)",
    styleLoading: "Chargement des styles…",
    styleNone: "Aucun style disponible — un nouveau document sera créé",
    styleHintLoading: "Chargement des styles…",
    styleHintUnavailable: "Les styles sont indisponibles. Un nouveau document peut tout de même être créé.",
    styleHintEmpty: "Aucun style enregistré. Un nouveau document sera créé.",
    styleHintReady: (count) => `${count} style${count > 1 ? "s" : ""} disponible${count > 1 ? "s" : ""}.`,
    formatLabel: "Type de document",
    formatWord: "Word (.docx)",
    formatPptx: "PowerPoint (.pptx)",
    formatExcel: "Excel (.xlsx)",
    formatHint: "Word peut utiliser un style enregistré. PowerPoint et Excel créent un nouveau fichier.",
    blueprintUploadLabel: "Ajouter un style enregistré",
    blueprintUploadHint: "Déposez un fichier .docx, .pptx ou .xlsx. Il est conservé en sécurité et disponible pour tous.",
    blueprintUploadButton: "Déposer le fichier",
    blueprintUploading: "Envoi…",
    blueprintUploaded: (name) => `« ${name} » a été enregistré.`,
    blueprintUploadError: "Impossible d’enregistrer ce fichier. Réessayez.",
    blueprintInvalidType: "Choisissez un fichier .docx, .pptx ou .xlsx.",
    blueprintDelete: "Supprimer",
    blueprintDeleting: "Suppression…",
    blueprintDeleted: "Style enregistré supprimé.",
    blueprintDeleteError: "Impossible de supprimer ce style. Réessayez.",
    blueprintBundledHint: "Les styles intégrés ne peuvent pas être supprimés.",
    retry: "Réessayer",
    tryAgain: "Réessayer",
    generating: "Préparation du document…",
    generate: "Créer le document",
    originalHint: "Les styles enregistrés ne sont jamais modifiés.",
    screenReaderGenerating: "Préparation de votre document.",
    ready: "Document prêt",
    whatChanged: "Ce qui a changé",
    download: "Télécharger le fichier",
    genericError: "Le document n’a pas pu être créé. Réessayez.",
  },
  sync: {
    snapshotTitle: "Emploi du temps actuel",
    snapshotDescription: "Les recherches utilisent l’emploi du temps déposé ici. Les cycles Q1 et Q2 alternent chaque semaine à partir du lundi 7 septembre 2026.",
    refresh: "Actualiser l’état",
    classes: "Classes",
    rooms: "Salles",
    sessions: "Séances de cours",
    activeWeek: "Semaine en cours",
    cacheReady: "Emploi du temps prêt",
    cacheInvalid: "Emploi du temps à vérifier",
    cacheMissing: "Aucun emploi du temps",
    versionLabel: "Numéro de mise à jour",
    lastSynced: "Dernière mise à jour",
    notSynced: "Pas encore mis à jour",
    weekStart: "Première semaine",
    sourceFile: "Nom du fichier",
    noTimetableTitle: "Aucun emploi du temps",
    noTimetableDescription: "Déposez le PDF de l’emploi du temps pour rendre les salles et les classes consultables.",
    uploadTitle: "Déposer un nouvel emploi du temps PDF",
    upToDate: "À jour",
    needsSync: "À mettre à jour",
    working: "Traitement…",
    uploadDescription: "Choisissez le PDF de l’emploi du temps des classes. Nous le lisons et le rendons disponible pour les recherches.",
    fileLabel: "Emploi du temps PDF",
    noFile: "Aucun fichier choisi. PDF jusqu’à 25 Mo.",
    replaceLabel: "Remplacer l’ancien emploi du temps",
    replaceHint: "Cochez cette case si le PDF contient l’emploi du temps complet. Sinon, les autres semaines sont conservées.",
    uploading: "Envoi en cours…",
    uploadButton: "Déposer l’emploi du temps",
    tempHint: "Votre fichier est supprimé après sa lecture.",
    syncComplete: "Emploi du temps mis à jour",
    resultLine: (sessions, classes, rooms, week, mode) =>
      `${sessions.toLocaleString("fr-FR")} séances · ${classes.toLocaleString("fr-FR")} classes · ${rooms.toLocaleString("fr-FR")} salles · ${week} · mode ${mode}`,
    cacheLine: (status, version) => `Emploi du temps ${status.toLowerCase()}${version !== null ? ` · mise à jour ${version}` : ""}`,
    modeReplace: "remplacement",
    modeMerge: "fusion",
    announceLoading: "Chargement de l’état de l’emploi du temps.",
    announceUploading: "Envoi de votre PDF.",
    announceComplete: "Emploi du temps mis à jour avec succès.",
    warningsNotice:
      "Certaines parties de l’emploi du temps demandent une vérification. Demandez à l’administrateur si vous avez besoin de détails.",
    loadError: "L’état de l’emploi du temps n’a pas pu être chargé. Réessayez.",
    chooseFileError: "Choisissez d’abord un emploi du temps PDF.",
    pdfError: "Le fichier doit être un PDF.",
    syncError: "L’emploi du temps n’a pas pu être mis à jour. Réessayez.",
    retry: "Réessayer",
  },
  help: {
    title: "Comment utiliser SHIFT",
    intro: "Quatre courts guides pour les tâches courantes. Choisissez celle dont vous avez besoin.",
    stepsLabel: "Étapes",
    examplesLabel: "Exemples prêts à l’emploi",
    sections: [
      {
        id: "schedule",
        title: "Recherche de salle et d’horaire",
        summary: "Vérifiez la disponibilité d’une salle ou trouvez des cours sans connaître de commandes.",
        steps: [
          "Ouvrez Horaires dans le menu du haut.",
          "Écrivez votre question en mots simples, puis choisissez Obtenir la réponse.",
          "Ajoutez une salle, un jour, une heure, une semaine ou un groupe seulement si cela aide.",
          "Lisez la réponse et les lignes d’horaire correspondantes ci-dessous.",
        ],
        examples: [
          "La salle C9 est-elle libre le lundi de 10 h 15 à 11 h 45 ?",
          "Quelles salles sont libres le mardi de 8 h 30 à 10 h en Q1 ?",
          "Quels cours sont prévus le mercredi après-midi pour le groupe L1-TI-1 ?",
        ],
      },
      {
        id: "documents",
        title: "Générateur de documents",
        summary: "Créez un fichier Word, PowerPoint ou Excel à partir d’une courte description ou d’un style enregistré.",
        steps: [
          "Ouvrez Documents dans le menu du haut.",
          "Choisissez Word, PowerPoint ou Excel.",
          "Décrivez ce que le document doit contenir, avec les noms et les dates.",
          "Choisissez un style Word enregistré, ou déposez un fichier .docx, .pptx ou .xlsx.",
          "Choisissez Créer le document, puis Télécharger le fichier.",
        ],
        examples: [
          "Utilisez le style Liste des Besoins actuel et mettez la date à aujourd’hui.",
          "Ajoutez 10 câbles HDMI à la liste de besoins datée du 22/11/2026.",
          "Rédigez une courte note sur l’entretien du laboratoire avec les étapes suivantes.",
        ],
      },
      {
        id: "timetable",
        title: "Mise à jour de l’emploi du temps PDF",
        summary: "Remplacez l’emploi du temps utilisé par les recherches lorsqu’un nouveau PDF est publié.",
        steps: [
          "Ouvrez Emploi du temps dans le menu du haut.",
          "Choisissez Déposer un nouvel emploi du temps PDF, puis sélectionnez le fichier.",
          "Cochez Remplacer l’ancien emploi du temps seulement si le PDF contient tout l’emploi du temps.",
          "Choisissez Déposer l’emploi du temps et attendez Emploi du temps mis à jour.",
        ],
        examples: [
          "Déposez le PDF Q1 exporté de l’outil de planification.",
          "Déposez le PDF complet de l’année et cochez Remplacer l’ancien emploi du temps.",
        ],
      },
      {
        id: "account",
        title: "Accès au compte",
        summary: "Connectez-vous, demandez un accès ou quittez l’espace en toute sécurité.",
        steps: [
          "Utilisez votre nom d’utilisateur ou e-mail et votre mot de passe à la connexion.",
          "Si vous avez besoin d’un compte, ouvrez Demander un accès et remplissez vos informations.",
          "Attendez l’approbation d’un administrateur avant de vous connecter.",
          "Choisissez Se déconnecter lorsque vous avez terminé, surtout sur un ordinateur partagé.",
        ],
        examples: [
          "Le compte de configuration est volk.",
          "Les nouveaux comptes sont examinés par un administrateur avant la connexion.",
        ],
      },
    ],
  },
};

const ar: Dictionary = {
  shell: {
    brandSubtitle: "Smart Hub for ISET Facilities & Timetables",
    department: "المعهد العالي للعلوم والتقنية بالرادس — قسم تقنية المعلومات",
    checkingSession: "جارٍ التحقق من جلستك…",
    workspaceSections: "أقسام مساحة العمل",
    language: "اللغة",
    signOut: "تسجيل الخروج",
    administrator: "مسؤول",
    member: "عضو",
    details: "التفاصيل",
    close: "إغلاق",
  },
  status: {
    checking: "جارٍ التحقق من الخدمات",
    online: "الخدمات جاهزة",
    degraded: "قاعدة البيانات غير متاحة",
    offline: "الخدمات غير متاحة",
    api: "الخدمة",
    database: "قاعدة البيانات",
    databaseResponse: "استجابة قاعدة البيانات",
    lastChecked: "آخر تحقق",
    responding: "تستجيب",
    unavailable: "غير متاحة",
    connected: "متصلة",
    checkingNow: "جارٍ التحقق…",
    refresh: "تحديث الحالة",
    error: "لم تستجب الخدمة. حاول مرة أخرى بعد قليل.",
  },
  nav: {
    schedule: "البرنامج",
    documents: "المستندات",
    timetable: "الجدول",
    help: "مساعدة",
    admin: "إدارة",
    scheduleTitle: "ابحث عن قاعة أو حصة",
    scheduleDescription: "اطرح سؤالك بكلمات بسيطة واطلع على الإجابة من الجدول الحالي.",
    documentsTitle: "أنشئ مستند وورد",
    documentsDescription: "صف ما تحتاجه، اختر نمطًا إن أردت، ثم نزّل الملف النهائي.",
    timetableTitle: "حدّث الجدول",
    timetableDescription: "ارفع ملف PDF الجديد ليستخدم البحث أحدث جدول.",
    helpTitle: "كيفية استخدام SHIFT",
    helpDescription: "أدلة قصيرة للمهام اليومية. لا حاجة لأي إعداد تقني.",
    adminTitle: "إدارة",
    adminDescription: "الحالة التقنية للخدمة والصيانة.",
  },
  auth: {
    secureAccess: "وصول آمن",
    welcome: "مرحبًا",
    intro: "سجّل الدخول إلى SHIFT للاطلاع على البرامج وتجهيز المستندات وتحديث الجدول.",
    accountAccess: "الوصول إلى الحساب",
    signInTab: "تسجيل الدخول",
    signUpTab: "طلب وصول",
    identity: "اسم المستخدم أو البريد الإلكتروني",
    identityPlaceholder: "اسم المستخدم أو البريد الإلكتروني",
    adminHint: "لحساب الإعداد، استخدم volk.",
    password: "كلمة المرور",
    passwordPlaceholder: "أدخل كلمة المرور",
    signIn: "تسجيل الدخول",
    signingIn: "جارٍ تسجيل الدخول…",
    fullName: "الاسم الكامل",
    fullNamePlaceholder: "اسمك الكامل",
    username: "اسم المستخدم",
    usernamePlaceholder: "اختر اسم مستخدم",
    email: "البريد الإلكتروني",
    emailPlaceholder: "name@example.com",
    passwordHint: "8 أحرف على الأقل",
    requestAccess: "إرسال الطلب",
    submitting: "جارٍ الإرسال…",
    signInError: "تعذّر تسجيل الدخول. تحقق من بياناتك وحاول مرة أخرى.",
    signUpError: "تعذّر إرسال الطلب. حاول مرة أخرى.",
    signUpUsernameTaken: "اسم المستخدم هذا مسجّل بالفعل.",
    signUpUsernamePending: "اسم المستخدم هذا بانتظار موافقة المسؤول بالفعل.",
    signUpUsernameRejected:
      "اسم المستخدم هذا مرتبط بحساب مرفوض. تواصل مع المسؤول.",
    signUpEmailTaken: "البريد الإلكتروني هذا مسجّل بالفعل.",
    signUpEmailPending: "البريد الإلكتروني هذا بانتظار موافقة المسؤول بالفعل.",
    signUpEmailRejected:
      "البريد الإلكتروني هذا مرتبط بحساب مرفوض. تواصل مع المسؤول.",
    noticeEmailSent: "تم إرسال الطلب. سيقوم أحد المسؤولين بمراجعته قريبًا.",
    noticePending: "تم إرسال الطلب. يمكنك تسجيل الدخول بعد الموافقة عليه.",
    pendingFooter: "تُراجَع الحسابات الجديدة من قبل مسؤول قبل السماح بتسجيل الدخول.",
  },
  schedule: {
    examples: [
      { label: "تحقق من قاعة", prompt: "هل القاعة C9 متاحة يوم الاثنين من 10:15 إلى 11:45؟" },
      { label: "ابحث عن قاعة متاحة", prompt: "ما القاعات المتاحة يوم الثلاثاء من 08:30 إلى 10:00 في الدورة Q1؟" },
      { label: "اسأل عن حصة", prompt: "ما المواد التي يدرسها الأستاذ دوبون في الدورة Q2؟" },
      { label: "اسأل عن البرنامج", prompt: "ما الحصص المقررة يوم الأربعاء بعد الظهر للمجموعة L1-TI-1؟" },
    ],
    actions: {
      check_room_availability: "فحص قاعة",
      find_available_rooms: "قاعات متاحة",
      query_schedule: "سؤال عن البرنامج",
    },
    available: "متاحة",
    occupied: "مشغولة",
    answerLabel: "الإجابة",
    filters: {
      room: "القاعة",
      day: "اليوم",
      date: "التاريخ",
      time_slot: "الوقت",
      week_badge: "الأسبوع",
      group: "المجموعة",
      class_name: "القسم",
      teacher: "الأستاذ",
      subject: "المادة",
      active_week: "الأسبوع الحالي",
    },
    routingNotes: {
      "Room check had no room; searched available rooms instead.":
        "لم يتم تحديد قاعة، لذلك بحثنا عن القاعات المتاحة.",
      "Room check had no room; answered as a general schedule query.":
        "لم يتم تحديد قاعة، لذلك جاءت الإجابة من الجدول.",
    },
    askTitle: "اطرح سؤالًا",
    askDescription: "اكتب سؤالك بكلمات بسيطة. أضف التفاصيل أدناه فقط عندما تساعد.",
    tryLabel: "جرّب",
    questionLabel: "سؤالك",
    questionHint: "اسأل عن قاعة أو حصة أو أستاذ أو وقت متاح.",
    questionPlaceholder: "مثال: هل القاعة C9 متاحة يوم الاثنين من 10:15 إلى 11:45؟",
    promptError: "اكتب سؤالًا عن قاعة أو عن الجدول.",
    optionalDetails: "تفاصيل اختيارية",
    detailsHint: "نضيف هذه التفاصيل إلى سؤالك.",
    room: "القاعة",
    day: "اليوم",
    time: "الوقت",
    week: "الأسبوع",
    group: "المجموعة",
    roomPlaceholder: "C9",
    dayPlaceholder: "الاثنين أو Monday",
    timePlaceholder: "10:15–11:45",
    weekPlaceholder: "Q1 / Q2",
    groupPlaceholder: "G1",
    checking: "جارٍ التحقق…",
    askButton: "اعثر على الإجابة",
    shortcut: "أو Ctrl + Enter للسؤال",
    noAnswerTitle: "لا توجد إجابة بعد",
    noAnswerDescription: "اطرح سؤالًا أعلاه أو اختر مثالًا للبدء.",
    updating: "جارٍ تحديث الإجابة…",
    freeRooms: "القاعات المتاحة",
    noFreeTitle: "لم נמצא قاعات متاحة",
    noFreeDescription: "جرّب وقتًا آخر أو أسبوعًا آخر.",
    conflicts: "التعارضات",
    showFewerConflicts: "عرض تعارضات أقل",
    showAllConflicts: (count) => `عرض كل التعارضات (${count})`,
    matchingRows: "بنود الجدول المطابقة",
    noMatchingRows: "لا توجد بنود في الجدول تطابق هذا السؤال.",
    showFewerRows: "عرض بنود أقل",
    showAllRows: (count) => `عرض كل البنود (${count})`,
    session: "حصة دراسية",
    error: "تعذّر الإجابة على السؤال. حاول مرة أخرى.",
  },
  word: {
    examples: [
      { label: "تحديث مستند", prompt: "استخدم النمط الحالي Liste des Besoins وحدّث التاريخ إلى اليوم." },
      { label: "تعديل قائمة احتياجات", prompt: "أضف 10 كابلات HDMI واحذف الشريط اللاصق من Liste des Besoins المؤرخة في 22/11/2026." },
      { label: "كتابة ملاحظة قصيرة", prompt: "اكتب ملاحظة قصيرة عن صيانة المختبر مع مقدمة والخطوات التالية." },
      { label: "تجهيز جدول قسم", prompt: "جهّز جدولًا للقسم بجدول واضح وقسم للملاحظات." },
    ],
    describeTitle: "صف المستند",
    describeDescription: "قل لنا ما تحتاجه. اختر نمطًا موجودًا إن أردت، أو ابدأ بصفحة فارغة.",
    tryLabel: "جرّب",
    contentLabel: "ما الذي يجب أن يحتويه المستند؟",
    contentHint: "اذكر الجهة المقصودة والنقاط الرئيسية وأي تواريخ أو أسماء.",
    contentPlaceholder: "مثال: استخدم نمط Liste des Besoins وحدّث التاريخ إلى اليوم وأضف 10 كابلات HDMI.",
    promptError: "صف المستند الذي تحتاجه.",
    classLabel: "القسم",
    optional: "اختياري",
    classPlaceholder: "مثال: L1-TI-1",
    classHint: "يضيف جدول القسم عندما يكون متاحًا.",
    styleLabel: "نمط المستند",
    styleAuto: "تلقائي (اختر نمطًا أو ابدأ من الصفر)",
    styleLoading: "جارٍ تحميل الأنماط…",
    styleNone: "لا توجد أنماط — سيتم إنشاء مستند جديد",
    styleHintLoading: "جارٍ تحميل الأنماط…",
    styleHintUnavailable: "الأنماط غير متاحة. لا يزال بإمكانك إنشاء مستند جديد.",
    styleHintEmpty: "لا توجد أنماط محفوظة. سيتم إنشاء مستند جديد.",
    styleHintReady: (count) =>
      count === 1
        ? "نمط واحد متاح."
        : count === 2
          ? "نمطان متاحان."
          : `${count} أنماط متاحة.`,
    formatLabel: "نوع المستند",
    formatWord: "Word (.docx)",
    formatPptx: "PowerPoint (.pptx)",
    formatExcel: "Excel (.xlsx)",
    formatHint: "يمكن لـ Word استخدام نمط محفوظ. أما PowerPoint وExcel فينشئان ملفًا جديدًا.",
    blueprintUploadLabel: "إضافة نمط محفوظ",
    blueprintUploadHint: "ارفع ملف .docx أو .pptx أو .xlsx. يُحفظ بأمان ويكون متاحًا للجميع.",
    blueprintUploadButton: "رفع الملف",
    blueprintUploading: "جارٍ الرفع…",
    blueprintUploaded: (name) => `تم حفظ «${name}».`,
    blueprintUploadError: "تعذّر حفظ هذا الملف. حاول مرة أخرى.",
    blueprintInvalidType: "اختر ملف .docx أو .pptx أو .xlsx.",
    blueprintDelete: "حذف",
    blueprintDeleting: "جارٍ الحذف…",
    blueprintDeleted: "تم حذف النمط المحفوظ.",
    blueprintDeleteError: "تعذّر حذف هذا النمط. حاول مرة أخرى.",
    blueprintBundledHint: "لا يمكن حذف الأنماط المدمجة.",
    retry: "حاول مرة أخرى",
    tryAgain: "حاول مرة أخرى",
    generating: "جارٍ تجهيز المستند…",
    generate: "أنشئ المستند",
    originalHint: "لا يتم تعديل الأنماط المحفوظة أبدًا.",
    screenReaderGenerating: "جارٍ تجهيز مستندك.",
    ready: "المستند جاهز",
    whatChanged: "ما الذي تغيّر",
    download: "نزّل الملف",
    genericError: "تعذّر إنشاء المستند. حاول مرة أخرى.",
  },
  sync: {
    snapshotTitle: "الجدول الحالي",
    snapshotDescription: "يستخدم البحث الجدول المرفوع هنا. تتناوب الدورتان Q1 وQ2 كل أسبوع بدءًا من الاثنين 7 سبتمبر 2026.",
    refresh: "تحديث الحالة",
    classes: "الأقسام",
    rooms: "القاعات",
    sessions: "الحصص",
    activeWeek: "الأسبوع الحالي",
    cacheReady: "الجدول جاهز",
    cacheInvalid: "الجدول يحتاج مراجعة",
    cacheMissing: "لا يوجد جدول بعد",
    versionLabel: "رقم التحديث",
    lastSynced: "آخر تحديث",
    notSynced: "لم يتم التحديث بعد",
    weekStart: "الأسبوع الأول",
    sourceFile: "اسم الملف",
    noTimetableTitle: "لا يوجد جدول بعد",
    noTimetableDescription: "ارفع ملف الجدول PDF لتصبح القاعات والأقسام قابلة للبحث.",
    uploadTitle: "ارفع جدول PDF جديدًا",
    upToDate: "محدّث",
    needsSync: "يحتاج تحديثًا",
    working: "جارٍ المعالجة…",
    uploadDescription: "اختر ملف PDF لجدول الحصص. سنقرأه ونجعله متاحًا للبحث.",
    fileLabel: "جدول PDF",
    noFile: "لم يتم اختيار ملف. PDF حتى 25 ميجابايت.",
    replaceLabel: "استبدال الجدول القديم",
    replaceHint: "اختر هذا الخيار فقط إذا كان الملف يحتوي على الجدول الكامل. وإلا، نحتفظ بالأسابيع الأخرى.",
    uploading: "جارٍ الرفع…",
    uploadButton: "ارفع الجدول",
    tempHint: "يُحذف ملفك بعد قراءته.",
    syncComplete: "تم تحديث الجدول",
    resultLine: (sessions, classes, rooms, week, mode) =>
      `${sessions.toLocaleString("ar-TN")} حصة · ${classes.toLocaleString("ar-TN")} قسم · ${rooms.toLocaleString("ar-TN")} قاعة · ${week} · نمط ${mode}`,
    cacheLine: (status, version) => `الجدول ${status}${version !== null ? ` · تحديث ${version}` : ""}`,
    modeReplace: "استبدال",
    modeMerge: "دمج",
    announceLoading: "جارٍ تحميل حالة الجدول.",
    announceUploading: "جارٍ رفع ملف PDF.",
    announceComplete: "تم تحديث الجدول بنجاح.",
    warningsNotice:
      "بعض أجزاء الجدول تحتاج إلى مراجعة. اسأل المسؤول إذا كنت تحتاج إلى التفاصيل.",
    loadError: "تعذّر تحميل حالة الجدول. حاول مرة أخرى.",
    chooseFileError: "اختر ملف جدول PDF أولًا.",
    pdfError: "يجب أن يكون الملف بصيغة PDF.",
    syncError: "تعذّر تحديث الجدول. حاول مرة أخرى.",
    retry: "حاول مرة أخرى",
  },
  help: {
    title: "كيفية استخدام SHIFT",
    intro: "أربعة أدلة قصيرة للمهام اليومية. اختر المهمة التي تحتاجها.",
    stepsLabel: "الخطوات",
    examplesLabel: "أمثلة جاهزة",
    sections: [
      {
        id: "schedule",
        title: "البحث عن قاعة أو برنامج",
        summary: "تحقق من خلو قاعة أو ابحث عن حصص دون معرفة أي أوامر.",
        steps: [
          "افتح البرنامج من القائمة في الأعلى.",
          "اكتب سؤالك بكلمات بسيطة، ثم اختر اعثر على الإجابة.",
          "أضف قاعة أو يومًا أو وقتًا أو أسبوعًا أو مجموعة فقط عندما يساعد ذلك.",
          "اقرأ الإجابة وبنود الجدول المطابقة أدناه.",
        ],
        examples: [
          "هل القاعة C9 متاحة يوم الاثنين من 10:15 إلى 11:45؟",
          "ما القاعات المتاحة يوم الثلاثاء من 08:30 إلى 10:00 في الدورة Q1؟",
          "ما الحصص المقررة يوم الأربعاء بعد الظهر للمجموعة L1-TI-1؟",
        ],
      },
      {
        id: "documents",
        title: "إنشاء المستندات",
        summary: "أنشئ ملف Word أو PowerPoint أو Excel من وصف قصير أو من نمط محفوظ.",
        steps: [
          "افتح المستندات من القائمة في الأعلى.",
          "اختر Word أو PowerPoint أو Excel.",
          "صف ما يجب أن يحتويه المستند، مع الأسماء والتواريخ.",
          "اختر نمط Word محفوظًا، أو ارفع ملف .docx أو .pptx أو .xlsx.",
          "اختر أنشئ المستند، ثم نزّل الملف.",
        ],
        examples: [
          "استخدم النمط الحالي Liste des Besoins وحدّث التاريخ إلى اليوم.",
          "أضف 10 كابلات HDMI إلى قائمة الاحتياجات المؤرخة في 22/11/2026.",
          "اكتب ملاحظة قصيرة عن صيانة المختبر مع الخطوات التالية.",
        ],
      },
      {
        id: "timetable",
        title: "تحديث جدول PDF",
        summary: "استبدل الجدول الذي يستخدمه البحث عند نشر ملف PDF جديد.",
        steps: [
          "افتح الجدول من القائمة في الأعلى.",
          "اختر ارفع جدول PDF جديدًا، ثم حدد الملف.",
          "اختر استبدال الجدول القديم فقط إذا كان الملف يحتوي على الجدول الكامل.",
          "اختر ارفع الجدول وانتظر ظهور تم تحديث الجدول.",
        ],
        examples: [
          "ارفع ملف جدول Q1 المصدَّر من أداة التخطيط.",
          "ارفع ملف السنة الكامل واختر استبدال الجدول القديم.",
        ],
      },
      {
        id: "account",
        title: "الوصول إلى الحساب",
        summary: "سجّل الدخول أو اطلب وصولًا أو اترك مساحة العمل بأمان.",
        steps: [
          "استخدم اسم المستخدم أو البريد الإلكتروني وكلمة المرور في شاشة الدخول.",
          "إذا كنت تحتاج حسابًا، افتح طلب وصول واملأ بياناتك.",
          "انتظر موافقة المسؤول قبل تسجيل الدخول.",
          "اختر تسجيل الخروج عند الانتهاء، خاصة على جهاز مشترك.",
        ],
        examples: [
          "حساب الإعداد هو volk.",
          "تُراجَع الحسابات الجديدة من قبل مسؤول قبل تسجيل الدخول.",
        ],
      },
    ],
  },
};

const dictionaries: Record<Language, Dictionary> = { en, fr, ar };

export const LOCALES: Record<Language, string> = {
  en: "en-GB",
  fr: "fr-FR",
  ar: "ar-TN",
};

function isLanguage(value: string | null): value is Language {
  return value === "en" || value === "fr" || value === "ar";
}

const languageListeners = new Set<() => void>();
let cachedLanguage: Language | null = null;

function readStoredLanguage(): Language {
  try {
    const stored = window.localStorage.getItem(LANGUAGE_STORAGE_KEY);
    if (isLanguage(stored)) return stored;
  } catch {
    // Storage can be unavailable in private browsing; English remains the default.
  }
  return "en";
}

function subscribeLanguage(listener: () => void) {
  languageListeners.add(listener);
  const handleStorage = (event: StorageEvent) => {
    if (event.key !== LANGUAGE_STORAGE_KEY) return;
    cachedLanguage = isLanguage(event.newValue) ? event.newValue : "en";
    listener();
  };
  window.addEventListener("storage", handleStorage);
  return () => {
    languageListeners.delete(listener);
    window.removeEventListener("storage", handleStorage);
  };
}

function getLanguageSnapshot(): Language {
  if (cachedLanguage === null) cachedLanguage = readStoredLanguage();
  return cachedLanguage;
}

function getServerLanguageSnapshot(): Language {
  return "en";
}

function writeLanguage(next: Language) {
  cachedLanguage = next;
  try {
    window.localStorage.setItem(LANGUAGE_STORAGE_KEY, next);
  } catch {
    // Ignore storage failures; the language still applies for this session.
  }
  languageListeners.forEach((listener) => listener());
}

type TranslationContextValue = {
  language: Language;
  locale: string;
  setLanguage: (language: Language) => void;
  t: Dictionary;
};

const TranslationContext = createContext<TranslationContextValue | null>(null);

export function LanguageProvider({ children }: { children: ReactNode }) {
  const language = useSyncExternalStore(
    subscribeLanguage,
    getLanguageSnapshot,
    getServerLanguageSnapshot,
  );
  const setLanguage = useCallback((next: Language) => writeLanguage(next), []);

  useEffect(() => {
    document.documentElement.lang = language;
    document.documentElement.dir = language === "ar" ? "rtl" : "ltr";
  }, [language]);

  return (
    <TranslationContext.Provider
      value={{
        language,
        locale: LOCALES[language],
        setLanguage,
        t: dictionaries[language],
      }}
    >
      {children}
    </TranslationContext.Provider>
  );
}

export function useTranslation(): TranslationContextValue {
  const value = useContext(TranslationContext);
  if (!value) {
    throw new Error("useTranslation must be used inside LanguageProvider");
  }
  return value;
}

export function LanguageSwitcher({ className = "" }: { className?: string }) {
  const { language, setLanguage, t } = useTranslation();

  return (
    <div
      role="group"
      aria-label={t.shell.language}
      className={`inline-flex shrink-0 items-center gap-0.5 rounded-lg border border-hairline bg-panel p-0.5 ${className}`}
    >
      {LANGUAGES.map((item) => {
        const active = item.code === language;
        return (
          <button
            key={item.code}
            type="button"
            lang={item.code}
            aria-label={`${t.shell.language}: ${item.name}`}
            aria-pressed={active}
            onClick={() => setLanguage(item.code)}
            className={[
              "inline-flex min-h-7 items-center justify-center rounded-md px-2 text-[11px] font-semibold transition-colors",
              active
                ? "bg-brand-soft text-brand"
                : "text-ink-subtle hover:bg-panel-muted hover:text-ink",
              "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus focus-visible:ring-offset-2 focus-visible:ring-offset-canvas",
            ].join(" ")}
          >
            {item.short}
          </button>
        );
      })}
    </div>
  );
}
