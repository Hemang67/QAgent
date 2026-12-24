import { useData } from '../useData';

// Loads a few APIs so the penetration test observes them:
//   /profile  — returns sensitive fields (excessive data exposure) and takes a
//               full-object PUT (mass assignment)
//   /me/1     — session-scoped record (a clean BOLA counterpart)
//   /settings — whitelisted update (a clean mass-assignment counterpart)
export default function Profile() {
  const { data } = useData('/profile');
  useData('/me/1');
  useData('/settings');
  return (
    <form>
      <h1>Profile</h1>
      <input name="displayName" defaultValue={data?.name ?? 'Demo'} />
    </form>
  );
}
