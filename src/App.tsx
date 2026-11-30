import { EntryScreen } from "./features/entry/EntryScreen";
import { RoomScreen } from "./features/room/RoomScreen";
import { matchRoomPath, navigate, usePathname } from "./lib/router";

export function App() {
  const pathname = usePathname();
  const roomId = matchRoomPath(pathname);

  if (roomId) return <RoomScreen key={roomId} roomId={roomId} />;
  if (pathname === "/") return <EntryScreen />;
  return (
    <main className="shell">
      <h1>타닥타닥</h1>
      <p>없는 화면이에요.</p>
      <a
        href="/"
        onClick={(event) => {
          event.preventDefault();
          navigate("/");
        }}
      >
        처음 화면으로
      </a>
    </main>
  );
}
