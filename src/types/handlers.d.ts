/**
 * Module that exports types pertaining to command handlers.
 */
declare module '@emulsify-cli/handlers' {
  import type { Platform, PlatformExpression } from '@emulsify-cli/config';

  export type InitHandlerOptions = {
    /** Git repository of the Emulsify starter to clone. */
    starter?: string | void;
    /** Commit, branch, or tag to checkout after cloning the starter repository. */
    checkout?: string | void;
    /** Platform name to use when platform auto-detection is unavailable or should be overridden. */
    platform?: Platform | void;
    /** Machine-friendly project folder/config name. */
    machineName?: string | void;
    /** Accept default values for missing init options without prompting. */
    yes?: boolean;
  };

  export type InstallSystemHandlerOptions = {
    repository?: string | void;
    checkout?: string | void;
    variant?: PlatformExpression | void;
    all?: boolean;
    skin?: string;
    colorways?: string;
    themes?: string;
    extras?: string;
    discardChanges?: boolean;
    /** Report component npm packages without changing the project manifest or running npm. */
    skipNpm?: boolean;
    /** Accept the guided installation review or direct install's npm packages. */
    yes?: boolean;
  };

  export type CreateSystemHandlerOptions = {
    /** Parent directory in which the standalone system repository is created. */
    directory?: string | void;
    /** Platform compatibility expression for the scaffold's first variant. */
    platform?: PlatformExpression | string | void;
    /** Whether to initialize the generated system as a Git repository. */
    git?: boolean;
    /** Homepage URI written to the generated system configuration. */
    homepage?: string | void;
    /** Repository URI written to the generated system configuration. */
    repository?: string | void;
    /** Accept defaults for all missing system scaffold values. */
    yes?: boolean;
    /** Preview the system scaffold without creating files or initializing Git. */
    dryRun?: boolean;
  };

  export type DetachSystemHandlerOptions = {
    /** Detach the configured system without prompting for confirmation. */
    yes?: boolean;
  };

  export type ListComponentHandlerOptions = {
    /** Limit the human-readable list to components recorded in the install lock. */
    installed?: boolean;
    /** Print the available and installed component names as JSON. */
    json?: boolean;
    /** Check the configured system's remote ref before reusing its local cache entry. */
    refresh?: boolean;
  };

  export type InstallComponentHandlerOptions = {
    force?: boolean;
    discardChanges?: boolean;
    all?: boolean;
    dryRun?: boolean;
    /** Accept the npm packages a component requires without prompting. */
    yes?: boolean;
    /** Report component npm packages without changing the project manifest or running npm. */
    skipNpm?: boolean;
    /** Check the configured system's remote ref before reusing its local cache entry. */
    refresh?: boolean;
  };

  export type CreateComponentHandlerOptions = {
    /** Variant structure directory name where the new component should be created. */
    directory?: string;
    /** Component implementation type to generate. */
    type?: string;
    /** Explicit custom element tag name for a Web Component. */
    tagName?: string;
    /** Deprecated component format alias. "default" maps to "twig" and "sdc" maps to "twig-sdc". */
    format?: string;
    /** Replace an existing component without prompting. */
    force?: boolean;
    /** Compatibility alias for force. */
    yes?: boolean;
    /** Preview planned component operations without writing, copying, or removing files. */
    dryRun?: boolean;
    /** Check the configured system's remote ref before reusing its local cache entry. */
    refresh?: boolean;
  };

  export type EjectComponentTemplatesHandlerOptions = {
    /** Eject templates for every supported component type. */
    all?: boolean;
    /** Replace existing selected component template overrides. */
    force?: boolean;
    /** Preview component template destinations without writing files. */
    dryRun?: boolean;
  };

  export type ClearCacheHandlerOptions = {
    /** Report cache contents without removing them. */
    dryRun?: boolean;
  };
}
