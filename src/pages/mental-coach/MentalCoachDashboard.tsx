import { useNavigate } from 'react-router-dom'
import { useAuth } from '../../context/AuthContext'
import StatCard from '../../components/ui/StatCard'
import TodayPanel from '../../components/calls/TodayPanel'
import { GradientCard } from '../../components/ui/Card'
import { useStaffStudents } from '../../lib/calls'
import { useUnreadCounts, dmChannelId } from '../../lib/chat'

export default function MentalCoachDashboard() {
  const { user } = useAuth()
  const navigate = useNavigate()
  const userId = user?.id ?? ''

  const { students: all } = useStaffStudents()
  const students = all.filter(s => s.mental_id === userId)

  const dmIds = students.map(s => dmChannelId(userId, s.id))
  const { counts } = useUnreadCounts(userId, dmIds, null)
  const unread = Object.values(counts).reduce((a, b) => a + b, 0)

  const completed = students.reduce((a, s) => a + s.mental_done, 0)
  const toSchedule = students.filter(s => s.status === 'active' && s.mental_done < s.planned_mental && !s.next_mental_at).length

  return (
    <div className="staff-dash p-6 max-w-6xl mx-auto">
      <div className="mb-8 lg:mb-5">
        <p className="text-sm font-medium" style={{ color: '#8495A3' }}>Area Mental Coach</p>
        <h1 className="text-2xl font-bold text-white mt-0.5">Ciao, {user?.name?.split(' ')[0]} 👋</h1>
      </div>

      <TodayPanel />

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 mb-6">
        <StatCard label="Studenti assegnati" value={String(students.length)} icon="👥" />
        <StatCard label="Sessioni completate" value={String(completed)} icon="✅" />
        <StatCard label="Da programmare" value={String(toSchedule)} icon="📅" />
        <StatCard label="Messaggi non letti" value={String(unread)} icon="💬" />
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 mb-6">
        <GradientCard
          title="Studenti"
          tag={`${students.length} assegnati`}
          gradient="from-[#155A72] via-[#0F455C] to-[#061D2A]"
          blob1="bg-[#5A9AB1]/40"
          blob2="bg-[#0A3346]/80"
          onClick={() => navigate('/staff/studenti')}
          className="staff-link h-36"
        />
        <GradientCard
          title="Calendario"
          tag={`${toSchedule} da programmare`}
          gradient="from-[#5A9AB1] via-[#286680] to-[#0A3346]"
          blob1="bg-[#7CBBD0]/50"
          blob2="bg-[#155A72]/70"
          onClick={() => navigate('/staff/calendario')}
          className="staff-link h-36"
        />
      </div>
    </div>
  )
}
