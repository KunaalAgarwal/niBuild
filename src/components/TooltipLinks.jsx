import { Fragment } from 'react';

/**
 * The links of a tooltip row, one after the other: [{ label, url, title }].
 * Each opens in a new tab; an entry without a `url` is shown as plain text.
 */
export default function TooltipLinks({ links }) {
    return links.map((link, index) => (
        <Fragment key={index}>
            {index > 0 && ', '}
            {link.url ? (
                <a
                    className="tooltip-link"
                    href={link.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    title={link.title}
                >
                    {link.label}
                </a>
            ) : (
                link.label
            )}
        </Fragment>
    ));
}
