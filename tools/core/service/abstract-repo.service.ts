import { getOctokit } from '@actions/github';

import type { AbstractOptionValues } from '#/class/abstract-option-values.class.ts';

const TAG_REGEX: RegExp = /^refs\/tags\/(yr-\d+.\d+(?:\.\d+){0,1})$/;

export abstract class AbstractRepoService<T extends AbstractOptionValues> {
    protected readonly octokit?: ReturnType<typeof getOctokit>;

    protected optionValues: T;

    public constructor() {
        this.optionValues = this.getOptionValues();
        if (this.optionValues.token) {
            this.octokit = getOctokit(this.optionValues.token);
        }
    }

    protected abstract getOptionValues(): T;

    protected isRelease(eventName: string): boolean {
        return eventName === 'release';
    }

    protected getTagName(ref: string): string | null {
        const match = ref.match(TAG_REGEX);
        if (!match || match?.length < 2) {
            return null;
        }

        return match[1];
    }
}
