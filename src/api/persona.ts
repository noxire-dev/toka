import type { PersonaManager } from "../core/personas.js";

/**
 * toka.persona — persona management API.
 *
 * Personas are distinct identities with their own self.md + observations.
 * Shared across personas: tools, notes, memory (they're about the project, not identity).
 */
export function createPersonaAPI(personas: PersonaManager) {
  return {
    /** Who is currently active */
    current(): string {
      return personas.activeName();
    },

    /** List all personas */
    async list(): Promise<
      Array<{
        name: string;
        active: boolean;
        createdAt: number;
        lastActiveAt: number | null;
        selfBytes: number;
      }>
    > {
      const all = await personas.list();
      return all.map(({ name, active, createdAt, lastActiveAt, selfBytes }) => ({
        name,
        active,
        createdAt,
        lastActiveAt,
        selfBytes,
      }));
    },

    /**
     * Switch active persona. Future reads of toka.self return the new persona's data.
     * Briefing will update on next refresh.
     */
    async switch(name: string): Promise<{ switched: true; active: string }> {
      await personas.switch(name);
      return { switched: true, active: name };
    },

    /**
     * Create a new persona with an optional initial self.md.
     * Does NOT switch to it automatically.
     */
    async create(
      name: string,
      initialSelf?: string,
    ): Promise<{ created: boolean; name: string }> {
      const created = await personas.create(name, initialSelf);
      return { created, name };
    },

    /** Delete a persona. Cannot delete the active one. */
    async delete(name: string): Promise<{ deleted: string }> {
      await personas.delete(name);
      return { deleted: name };
    },
  };
}
