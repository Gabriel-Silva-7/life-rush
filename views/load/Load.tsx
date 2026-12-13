import { Component, Suspense, use, useState } from "react";
import type { ComponentType, ErrorInfo, ReactNode } from "react";
import type { Preloadable } from "../../viewkit/preload";

// Telas carregadas sob demanda. Enquanto o código não chega aparece um cartão de "Carregando"; se a rede falhar, um
// cartão com "Tentar de novo" no lugar da tela, sem derrubar o resto do jogo.

/**
 * Componente que desenha na hora quando o módulo já chegou (pedido antes, em segundo plano) e, senão, suspende até ele
 * chegar. Uma falha vai para o `LoadBoundary` mais próximo; o próximo desenho tenta de novo.
 */
export function lazyScreen<P extends object>(mod: Preloadable<ComponentType<P>>, name: string): ComponentType<P> {
  function PendingScreen(props: P) {
    const Loaded = use(mod.load());
    return <Loaded {...props} />;
  }

  function Screen(props: P) {
    // Mantém a mesma entrada após a montagem, inclusive quando a tela abriu antes de o módulo chegar.
    const [Loaded] = useState(() => mod.current() ?? PendingScreen);
    return <Loaded {...props} />;
  }
  Screen.displayName = `Lazy(${name})`;
  return Screen;
}

/** Cartão no lugar de uma tela que ainda não chegou ou não pôde ser carregada. */
export function LoadCard({ children }: { children: ReactNode }) {
  return (
    <div className="proto mm-screen load-screen" data-screen="loading">
      <div className="mm-card load-card">{children}</div>
    </div>
  );
}

export function LoadingCard({ label = "Carregando…" }: { label?: string }) {
  return (
    <LoadCard>
      <p className="load-status" role="status">{label}</p>
    </LoadCard>
  );
}

interface BoundaryProps {
  readonly children: ReactNode;
  readonly onRetry: () => void;
}

interface BoundaryState {
  readonly failed: boolean;
}

class Boundary extends Component<BoundaryProps, BoundaryState> {
  state: BoundaryState = { failed: false };

  static getDerivedStateFromError(): BoundaryState {
    return { failed: true };
  }

  componentDidCatch(error: unknown, info: ErrorInfo) {
    // Fica no console para diagnóstico; a tela mostra o cartão de nova tentativa.
    console.warn("Falha ao carregar uma tela do jogo.", error, info.componentStack);
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <LoadCard>
        <p className="load-status" role="alert">Não foi possível carregar esta parte do jogo. Confira a conexão e tente de novo.</p>
        <button type="button" className="mm-button is-primary" onClick={this.props.onRetry}>
          Tentar de novo
        </button>
      </LoadCard>
    );
  }
}

/**
 * Suspense e tratamento de erro juntos. "Tentar de novo" remonta o conteúdo, que pede o módulo outra vez. A partida
 * fica no App: nada do jogo se perde enquanto a tela é recarregada.
 */
export function LoadBoundary({ children, label }: { children: ReactNode; label?: string }) {
  const [attempt, setAttempt] = useState(0);
  return (
    <Boundary key={attempt} onRetry={() => setAttempt((n) => n + 1)}>
      <Suspense fallback={<LoadingCard label={label} />}>{children}</Suspense>
    </Boundary>
  );
}
