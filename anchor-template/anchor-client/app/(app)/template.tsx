// Each screen settles in as it opens. Templates remount on every navigation; layouts do not.
export default function Template({ children }: { children: React.ReactNode }) {
  return <div className="page-in">{children}</div>;
}
