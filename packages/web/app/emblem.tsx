export function Emblem({trend}:{trend:boolean}) {
  return <svg className="emblem" viewBox="0 0 64 64" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" aria-hidden="true">
    {trend ? <>
      <path d="M8 47h11V36h11V25h11V14h14M44 8h12v12M9 54h18V43h11V32h11V21"/>
      <path d="m8 32 12-12 4 4 12-12"/>
    </> : <>
      <path d="M8 24v16m8-24v32m8-15v16m8-41v48m8-39v30m8-23v16m8-12v8"/>
      <path d="M5 32h54" opacity=".45"/>
    </>}
  </svg>;
}
