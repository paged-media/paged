// A file to choose, as a button of the panel's own: the browser's file
// field says its words in the browser's language and look.

import * as React from "react";
import { defineMessages, t } from "@paged-media/strings";

const M = defineMessages("image.fileChoice", {
  choose: "Choose a file…",
});

export function FileChoice({
  label,
  accept,
  disabled,
  onFile,
  ...rest
}: {
  /** What the file is for. */
  label: string;
  accept: string;
  disabled: boolean;
  onFile: (file: File) => void;
} & Record<`data-${string}`, string | boolean>) {
  const id = React.useId();
  return (
    <div className="pg-field">
      <span className="pg-field-name" id={id}>
        {label}
      </span>
      <label
        className="pg-outline-button"
        style={{
          position: "relative",
          justifySelf: "start",
          alignSelf: "flex-start",
          opacity: disabled ? 0.5 : 1,
        }}
      >
        {t(M.choose)}
        <input
          {...rest}
          type="file"
          accept={accept}
          aria-labelledby={id}
          disabled={disabled}
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) onFile(file);
          }}
          style={{
            position: "absolute",
            inset: 0,
            width: "100%",
            opacity: 0,
            cursor: "inherit",
          }}
        />
      </label>
    </div>
  );
}
