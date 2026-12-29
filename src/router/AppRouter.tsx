import { BrowserRouter, Routes, Route, Navigate, useLocation } from 'react-router-dom'
import { useAuth } from '../context/AuthContext'
import { RESET_PATH } from '../lib/authRecovery'
import AppLayout from '../components/layout/AppLayout'
import RequireRole from '../components/auth/RequireRole'
import RequireFullAccess from '../components/auth/RequireFullAccess'
import AccessGate from '../components/auth/AccessGate'
import LoginPage from '../pages/auth/LoginPage'
import ResetPasswordPage from '../pages/auth/ResetPasswordPage'
import PrivacyPolicy from '../pages/legal/PrivacyPolicy'
import SupportPage from '../pages/legal/SupportPage'
import AccountDeletion from '../pages/legal/AccountDeletion'

// Student pages
import StudentDashboard from '../pages/student/StudentDashboard'
import StudentPercorso from '../pages/student/StudentPercorso'
import StudentCorsi from '../pages/student/StudentCorsi'
import StudentCategoryDetail from '../pages/student/StudentCategoryDetail'
import StudentLezione from '../pages/student/StudentLezione'
import StudentDiario from '../pages/student/StudentDiario'
import StudentCompiti from '../pages/student/StudentCompiti'
import StudentMentalCoach from '../pages/student/StudentMentalCoach'
import StudentLive from '../pages/student/StudentLive'
import StudentLivePlayer from '../pages/student/StudentLivePlayer'
import StudentCalendario from '../pages/student/StudentCalendario'
import StudentProgressi from '../pages/student/StudentProgressi'
import StudentJournal from '../pages/student/StudentJournal'
import StudentSpaceQuant from '../pages/student/StudentSpaceQuant'
import StudentResearch from '../pages/student/StudentResearch'
import StudentResearchDetail from '../pages/student/StudentResearchDetail'

// Shared
import ChatPage from '../pages/shared/ChatPage'

// Staff (coach, mental coach, admin): call e schede studente
import StaffCalendario from '../pages/staff/StaffCalendario'
import StaffStudenti from '../pages/staff/StaffStudenti'
import StaffScheda from '../pages/staff/StaffScheda'

// Coach pages
import CoachDashboard from '../pages/coach/CoachDashboard'
import CoachReview from '../pages/coach/CoachReview'
import CoachSegnalazioni from '../pages/coach/CoachSegnalazioni'
import CoachLive from '../pages/coach/CoachLive'

// Mental Coach pages
import MentalCoachDashboard from '../pages/mental-coach/MentalCoachDashboard'
import MentalCoachNote from '../pages/mental-coach/MentalCoachNote'
import MentalCoachLive from '../pages/mental-coach/MentalCoachLive'
import MentalCoachSegnalazioni from '../pages/mental-coach/MentalCoachSegnalazioni'

// Admin pages
import AdminDashboard from '../pages/admin/AdminDashboard'
import AdminUtenti from '../pages/admin/AdminUtenti'
import AdminContenuti from '../pages/admin/AdminContenuti'
import AdminStatistiche from '../pages/admin/AdminStatistiche'
import AdminChat from '../pages/admin/AdminChat'
import AdminSegnalazioni from '../pages/admin/AdminSegnalazioni'
import AdminProgramma from '../pages/admin/AdminProgramma'
import AdminResearch from '../pages/admin/AdminResearch'

function PrivateRoutes() {
  const { user } = useAuth()
  if (!user) return <Navigate to="/login" replace />

  const defaultPath = {
    student: '/student',
    coach: '/coach',
    mental_coach: '/mental-coach',
    admin: '/admin',
  }[user.role]

  return (
    <Routes>
      <Route element={<AccessGate />}>
      <Route element={<AppLayout />}>
        {/* Student — aperte anche all'utente gratuito */}
        <Route path="/student" element={<StudentDashboard />} />
        <Route path="/student/corsi" element={<StudentCorsi />} />
        {/* NOTE: /lezione/:id must come before /:categoryId so static "lezione" wins */}
        <Route path="/student/corsi/lezione/:lessonId" element={<StudentLezione />} />
        <Route path="/student/corsi/:categoryId" element={<StudentCategoryDetail />} />
        <Route path="/student/chat" element={<ChatPage />} />
        <Route path="/student/progressi" element={<StudentProgressi />} />
        {/* Beta ristretta: accesso verificato dentro il componente stesso
            (solo admin + chi è abilitato in spacequant_access), non dal tier. */}
        <Route path="/student/spacequant" element={<StudentSpaceQuant />} />
        {/* Institutional Research: accesso deciso dall'admin (research_config.audience),
            verificato server-side da research_has_access() e dalla RLS. */}
        <Route path="/student/research" element={<StudentResearch />} />
        <Route path="/student/research/r/:articleId" element={<StudentResearchDetail />} />
        <Route path="/student/research/:tab" element={<StudentResearch />} />

        {/* Student — riservate ai paganti: l'utente gratuito vede l'upsell */}
        <Route element={<RequireFullAccess />}>
          <Route path="/student/percorso" element={<StudentPercorso />} />
          <Route path="/student/diario" element={<StudentDiario />} />
          <Route path="/student/compiti" element={<StudentCompiti />} />
          <Route path="/student/mental-coach" element={<StudentMentalCoach />} />
          <Route path="/student/live" element={<StudentLive />} />
          <Route path="/student/live/:liveId" element={<StudentLivePlayer />} />
          <Route path="/student/calendario" element={<StudentCalendario />} />
          <Route path="/student/journal" element={<StudentJournal />} />
        </Route>

        {/* Call e schede studente — tutto lo staff */}
        <Route element={<RequireRole roles={['coach', 'mental_coach', 'admin']} />}>
          <Route path="/staff/calendario" element={<StaffCalendario />} />
          <Route path="/staff/studenti" element={<StaffStudenti />} />
          <Route path="/staff/studenti/:studentId" element={<StaffScheda />} />
        </Route>

        {/* Coach — solo ruolo coach */}
        <Route element={<RequireRole roles={['coach']} />}>
          <Route path="/coach" element={<CoachDashboard />} />
          <Route path="/coach/studenti" element={<Navigate to="/staff/studenti" replace />} />
          <Route path="/coach/review" element={<CoachReview />} />
          <Route path="/coach/live" element={<CoachLive />} />
          <Route path="/coach/segnalazioni" element={<CoachSegnalazioni />} />
          <Route path="/coach/chat" element={<ChatPage />} />
        </Route>

        {/* Mental Coach — solo ruolo mental_coach */}
        <Route element={<RequireRole roles={['mental_coach']} />}>
          <Route path="/mental-coach" element={<MentalCoachDashboard />} />
          <Route path="/mental-coach/studenti" element={<Navigate to="/staff/studenti" replace />} />
          <Route path="/mental-coach/sessioni" element={<Navigate to="/staff/calendario" replace />} />
          <Route path="/mental-coach/live" element={<MentalCoachLive />} />
          <Route path="/mental-coach/note" element={<MentalCoachNote />} />
          <Route path="/mental-coach/segnalazioni" element={<MentalCoachSegnalazioni />} />
          <Route path="/mental-coach/chat" element={<ChatPage />} />
        </Route>

        {/* Admin — solo ruolo admin */}
        <Route element={<RequireRole roles={['admin']} />}>
          <Route path="/admin" element={<AdminDashboard />} />
          <Route path="/admin/utenti" element={<AdminUtenti />} />
          <Route path="/admin/contenuti" element={<AdminContenuti />} />
          <Route path="/admin/programma" element={<AdminProgramma />} />
          <Route path="/admin/research" element={<AdminResearch />} />
          <Route path="/admin/statistiche" element={<AdminStatistiche />} />
          <Route path="/admin/segnalazioni" element={<AdminSegnalazioni />} />
          <Route path="/admin/chat" element={<AdminChat />} />
        </Route>

        <Route path="*" element={<Navigate to={defaultPath} replace />} />
      </Route>
      </Route>
    </Routes>
  )
}

// Alberatura delle rotte. Sta dentro il BrowserRouter (usa useLocation) e resta
// SEMPRE lo stesso nodo React: così, quando `recoveryMode` si spegne a reset
// completato, ResetPasswordPage non viene rimontata e la schermata di conferma
// resta a video.
function RoutesTree() {
  const { isAuthenticated, recoveryMode } = useAuth()
  const location = useLocation()

  // Recupero password: il link dell'email crea una sessione VALIDA, quindi senza
  // questo dirottamento l'utente finirebbe dritto in dashboard senza impostare la
  // nuova password. Copre anche il caso in cui Supabase rimandi al Site URL (`/`)
  // invece che a /reset-password, es. se l'URL non è nell'allowlist dei redirect.
  if (recoveryMode && location.pathname !== RESET_PATH) {
    return <Navigate to={RESET_PATH} replace />
  }

  return (
    <Routes>
      {/* Pagine pubbliche (accessibili senza login) — richieste da App Store */}
      <Route path="/privacy" element={<PrivacyPolicy />} />
      <Route path="/support" element={<SupportPage />} />
      <Route path="/account-deletion" element={<AccountDeletion />} />
      {/* Reset password: pubblica. Ci si arriva dal link email, che crea una
          sessione → NON va nascosta a chi risulta autenticato. */}
      <Route path={RESET_PATH} element={<ResetPasswordPage />} />
      <Route
        path="/login"
        element={isAuthenticated ? <Navigate to="/" replace /> : <LoginPage />}
      />
      <Route path="/*" element={<PrivateRoutes />} />
    </Routes>
  )
}

export default function AppRouter() {
  const { loading } = useAuth()

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center" style={{ background: '#070812' }}>
        <div className="w-8 h-8 rounded-full border-2 border-ist-400 border-t-transparent animate-spin" />
      </div>
    )
  }

  return (
    <BrowserRouter>
      <RoutesTree />
    </BrowserRouter>
  )
}
