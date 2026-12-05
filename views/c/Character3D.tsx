import { forwardRef, useImperativeHandle, useMemo, useRef } from "react";
import { BackSide, CanvasTexture, Color, FrontSide, GreaterDepth, LatheGeometry, MeshStandardMaterial, Vector2 } from "three";
import type { Group, Mesh } from "three";
import { outfitAccent, outfitColors, palette } from "../../viewkit/scene";
import type { CharacterHandle, Outfit } from "../../viewkit/scene";

export interface Character3DHandle extends CharacterHandle {
  readonly root: Group | null;
  readonly legs: readonly [Group | null, Group | null];
  /** Liga a silhueta que aparece por cima do que tapa o boneco. */
  setGhost(visible: boolean): void;
}

// Mesmo boneco da vista A, em primitivas low-poly. Só o material do tronco/braços, o colarinho
// (variante a) e o listrado (variante b) formam a camada `roupa`. Contorno escuro (casco invertido),
// sombra de contato e uma silhueta que só aparece quando algo à frente tapa o boneco.
/** Brilho próprio: mantém o boneco legível na face em sombra (luz lateral). */
const GLOW = 0.3;

export const Character3D = forwardRef<Character3DHandle>(function Character3D(_props, ref) {
  const root = useRef<Group>(null);
  const legL = useRef<Group>(null);
  const legR = useRef<Group>(null);
  const ghost = useRef<Mesh>(null);

  const stripeMaterial = useMemo(() => new MeshStandardMaterial({ color: outfitAccent.a, emissive: outfitAccent.a, emissiveIntensity: GLOW, flatShading: true, roughness: 0.9 }), []);
  const clothes = useMemo(() => new MeshStandardMaterial({ color: outfitColors.a, emissive: outfitColors.a, emissiveIntensity: GLOW, flatShading: true, roughness: 0.9 }), []);
  const ghostGeometry = useMemo(
    () =>
      new LatheGeometry(
        [[0.01, 0], [0.38, 0.02], [0.4, 0.5], [0.5, 0.7], [0.48, 1.15], [0.34, 1.2], [0.54, 1.5], [0.54, 1.85], [0.16, 2.2], [0.01, 2.24]].map(([x, y]) => new Vector2(x, y)),
        14,
      ),
    [],
  );
  const contact = useMemo(() => {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 64;
    const context = canvas.getContext("2d");
    if (context) {
      const gradient = context.createRadialGradient(32, 32, 2, 32, 32, 32);
      gradient.addColorStop(0, "rgba(40,28,20,0.62)");
      gradient.addColorStop(0.55, "rgba(40,28,20,0.28)");
      gradient.addColorStop(1, "rgba(40,28,20,0)");
      context.fillStyle = gradient;
      context.fillRect(0, 0, 64, 64);
    }
    return new CanvasTexture(canvas);
  }, []);

  useImperativeHandle(ref, () => ({
    get root() {
      return root.current;
    },
    get legs() {
      return [legL.current, legR.current] as const;
    },
    setGhost(visible: boolean) {
      if (ghost.current) ghost.current.visible = visible;
    },
    setOutfit(outfit: Outfit) {
      clothes.color.set(outfitColors[outfit]);
      clothes.emissive.set(outfitColors[outfit]);
      stripeMaterial.color.set(outfitAccent[outfit]);
      stripeMaterial.emissive.set(outfitAccent[outfit]);
      if (root.current) root.current.userData.outfit = outfit;
    },
  }));

  const flat = { flatShading: true, roughness: 0.9, emissiveIntensity: GLOW } as const;
  return (
    <group ref={root} scale={1.2} userData={{ character: "boneco", outfit: "a" }}>
      <mesh position={[0, 0.04, 0]} rotation={[-Math.PI / 2, 0, 0]} renderOrder={1}>
        <planeGeometry args={[1.5, 1.5]} />
        <meshBasicMaterial map={contact} transparent depthWrite={false} />
      </mesh>

      {[-1, 1].map((side) => (
        <group key={side} ref={side < 0 ? legL : legR} position={[side * 0.13, 0.54, 0]}>
          <mesh position={[0, -0.28, 0]} castShadow>
            <boxGeometry args={[0.18, 0.54, 0.18]} />
            <meshStandardMaterial color="#3B4466" emissive="#3B4466" {...flat} />
          </mesh>
          <mesh position={[0, -0.5, 0.05]} castShadow>
            <boxGeometry args={[0.2, 0.12, 0.3]} />
            <meshStandardMaterial color={palette.tinta} {...flat} />
          </mesh>
        </group>
      ))}

      <mesh position={[0, 0.86, 0]} castShadow>
        <cylinderGeometry args={[0.32, 0.38, 0.64, 7]} />
        <primitive object={clothes} attach="material" />
      </mesh>
      <mesh position={[0, 0.86, 0]} scale={1.1}>
        <cylinderGeometry args={[0.32, 0.38, 0.64, 7]} />
        <meshBasicMaterial color={palette.tinta} side={BackSide} />
      </mesh>
      {[0.98, 0.8].map((y, i) => (
        <mesh key={y} position={[0, y, 0]}>
          <cylinderGeometry args={[0.332 + i * 0.03, 0.345 + i * 0.03, 0.08, 7]} />
          <primitive object={stripeMaterial} attach="material" />
        </mesh>
      ))}
      {[-1, 1].map((side) => (
        <group key={side} position={[side * 0.46, 1.06, 0]} rotation={[0, 0, side * -0.18]}>
          <mesh position={[0, -0.26, 0]} castShadow>
            <boxGeometry args={[0.15, 0.5, 0.15]} />
            <primitive object={clothes} attach="material" />
          </mesh>
          <mesh position={[0, -0.56, 0]}>
            <sphereGeometry args={[0.1, 6, 5]} />
            <meshStandardMaterial color={palette.pele} emissive={palette.pele} {...flat} />
          </mesh>
        </group>
      ))}

      <mesh position={[0, 1.58, 0]} castShadow>
        <icosahedronGeometry args={[0.43, 1]} />
        <meshStandardMaterial color={palette.pele} emissive={palette.pele} {...flat} />
      </mesh>
      <mesh position={[0, 1.58, 0]} scale={1.1}>
        <icosahedronGeometry args={[0.43, 1]} />
        <meshBasicMaterial color={palette.tinta} side={BackSide} />
      </mesh>
      <mesh position={[0, 1.64, -0.05]} rotation={[-0.5, 0, 0]}>
        <sphereGeometry args={[0.455, 8, 5, 0, Math.PI * 2, 0, Math.PI / 2.3]} />
        <meshStandardMaterial color="#4A3328" emissive="#4A3328" {...flat} />
      </mesh>
      <mesh position={[0, 2.1, 0]}>
        <sphereGeometry args={[0.12, 7, 5]} />
        <meshStandardMaterial color="#F6C84C" emissive="#F6C84C" {...flat} />
      </mesh>
      {[-1, 1].map((side) => (
        <mesh key={side} position={[side * 0.15, 1.56, 0.39]}>
          <sphereGeometry args={[0.065, 6, 4]} />
          <meshBasicMaterial color={palette.tinta} />
        </mesh>
      ))}

      {/* Silhueta de oclusão: só desenha onde a profundidade da cena é menor (algo à frente). */}
      <mesh ref={ghost} geometry={ghostGeometry} position={[0, 0, 0]} renderOrder={50} visible={false}>
        <meshBasicMaterial color={new Color("#3d3057")} transparent opacity={0.5} depthFunc={GreaterDepth} depthWrite={false} side={FrontSide} polygonOffset polygonOffsetFactor={-4} polygonOffsetUnits={-4} />
      </mesh>
    </group>
  );
});
