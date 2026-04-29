export default function PageLayout({ children }) {
  return (
    <main
      style={{
        paddingLeft: "1cm",
        paddingRight: "1rem",
        paddingTop: "2.5rem",
        background: "#f9fafb",
        minHeight: "100vh",
      }}
    >
      {children}
    </main>
  );
}
