// Inline citation markers. The prompt asks for [DOC:chk_…], but models differ:
// gpt-oss drops the DOC: prefix and sometimes uses 【…】 brackets. Accept all of
// them so citations survive a provider swap. Group 1 is the chunk id.
export const CITATION_MARKER_SOURCE = String.raw`[\[【](?:DOC:)?(chk_[A-Za-z0-9]+)[\]】]`;

export function citationMarkerRegex(): RegExp {
  return new RegExp(CITATION_MARKER_SOURCE, "g");
}
