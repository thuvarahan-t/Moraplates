export default function CanteenDirectoryUnavailable({ title, onRetry }) {
  return (
    <div className="card empty">
      <h3>{title}</h3>
      <p>Campus canteen locations are still available in the read-only directory.</p>
      <a className="btn sm" href="/campus-canteens.html">Browse campus canteens</a>
      <button className="btn sm ghost" type="button" onClick={onRetry}>Retry canteens</button>
    </div>
  )
}
