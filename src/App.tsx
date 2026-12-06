import { AuthGate } from './auth/AuthGate'
import { useRoute } from './lib/route'
import { GameScreen } from './screens/GameScreen'
import { NewGameScreen } from './screens/NewGameScreen'
import { SavesScreen } from './screens/SavesScreen'

export default function App() {
  const route = useRoute()
  return (
    <AuthGate>
      <div className="min-h-dvh bg-slate-950 text-slate-100">
        {route.name === 'play' ? <GameScreen key={route.adventureId} adventureId={route.adventureId} openPostcard={!!route.postcard} /> : route.name === 'new' ? <NewGameScreen /> : <SavesScreen />}
      </div>
    </AuthGate>
  )
}
