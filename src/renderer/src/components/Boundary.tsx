import { Component, type ReactNode } from 'react'

/** Without this, one error while drawing the screen would leave the user with an empty window. */
export class Boundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false }

  static getDerivedStateFromError() {
    return { failed: true }
  }

  componentDidCatch(e: unknown) {
    window.geoview.logError(`Screen: ${e instanceof Error ? e.stack : e}`)
  }

  render() {
    if (!this.state.failed) return this.props.children
    return (
      <div className="crash" role="alert">
        <h1>Something went wrong on this screen</h1>
        <p>Your saved maps are safe. If it happens again, use Help → Save diagnostic file and send it to the developer.</p>
        {/* Only the screen is built again; the open map and its unsaved changes are still in the store. */}
        <button className="primary" onClick={() => this.setState({ failed: false })}>
          Reload
        </button>
      </div>
    )
  }
}
