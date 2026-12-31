# Compiled programs wait for the next scene

Restarting a 3D scene compiled its shaders again, and the player saw a hitch on each respawn: 10 programs on WebGL2 and 12 on WebGPU in the third-person demo, 64 ms for the first two frames against 33 for two normal ones with the CPU slowed down four times (issue #488, item C7 of #432). Issue #410 had solved it for 2D scenes by keeping the materials of the old scene for a while. Now a 3D scene that takes the place of another compiles nothing that the other had compiled.

**What is kept is the program, not what is drawn with it.** three already shares a program among everything that needs the same two shaders, counts its users, and frees it with the last one. The Game adds one use of its own to each program after each frame of a 3D scene (`ScenePrograms`), however many objects share it. Whatever a scene draws is covered by that alone: glbs, basic shapes, copies, lights, shadow maps, particles, the environment, the sky, the fog, the ambient occlusion, the Post Effects and what a game draws by itself. None of them changed. The geometries, materials, textures and shadow maps of a scene are freed with it, as before.

**A program goes when a whole scene went by without it.** The moment is the one of issue #410: the new scene has drawn and run 60 Simulation Steps, or yet another scene is loaded over it. Then a program is freed if only the Game uses it and nothing else has used it since the last time this ran. So what only the old scene used is freed at the replacement after its own, and not at its own. That margin of one scene is what makes the rest work without knowing which scene used what:

- What the old scene destroyed before the restart, such as the last enemy of its kind, is still compiled when it comes back.
- What the new scene has off camera for its first second is still compiled when the player turns to it.
- A scene that is different at each restart, with another number of copies each time, leaves the programs of the last ones and no more.
- What something keeps alive a little longer, such as the material of an emitter, only delays its program.

`unloadScene()` called by the game frees them all at once, as before. If the load of a scene throws, the same check runs before the error goes on, together with the rest of what waited for that scene: its images, its materials, its environment and its sky.

**Limit: the glb files stay on the GPU until `Game.dispose()`.** The cache of files keeps the geometries and textures of each glb that was drawn, in whatever scene, as it did (ADR 0019). "Freed" here is about what each scene creates.

**It reads an internal of three.** `renderer._pipelines` has no public equivalent. Its shape is checked before it is used: with a three that changes it, nothing is kept, a restart compiles as it did, and the end-to-end check fails.

## Considered options

- **Keeping the materials and lights of the old scene**, as issue #410 does with `retire()`. It would hold the objects, lights and shadow maps of two scenes, and still lose the program of what was destroyed during the game. Rejected.
- **One object kept for each file or shape that nothing shows any more.** It covers the enemy, and needs to know who shows each file, each shape and each set of copies. Rejected.
- **Noting which scene used each program**, and freeing at a replacement what the live one has not used. It compiles again what is off camera for the first second, and never frees anything when the same scene restarts. Rejected.

## Accepted risks

- **What does not show in a whole game compiles again the next time.** An enemy that a player never met between two restarts has no program after the second one.
- **The programs of a scene live one replacement more** than the scene. A program is small beside a texture, and there are as many as different shaders, not as objects.
- **During one scene they only add up.** Before, one was freed with the last object that used it. Now it waits for a replacement, so a game that makes a different shader each time, such as a `Model` with another number of `copies` for each spawn, keeps one for each of them until its scenes go by. It is also so in the editor, whose viewport is a Game.
- **three still builds the text of each shader** in JavaScript before it finds the program, so a restart costs more than a normal frame.

## Consequences

2D scenes keep their programs as issue #410 left them. The only change for them is the load that throws.

Unit tests run the rule on three's own count of users. The `third-person-respawn` end-to-end group counts, on WebGL2, what the demo compiles when it restarts with every skeleton destroyed, what is alive after many restarts, and what a small scene for each part compiles when it loads again. The WebGPU end-to-end groups and the benchmark run when the stage of #432 closes.
