import type { TemplateAppModel } from './template-app-model.class.ts';

export class TemplateModel {
    app!: TemplateAppModel;
    sourceDir!: string;
    outputDir!: string;
    setupIconFile!: string;
    licenseFile!: string;
    innoResourcesDir!: string;
    outputBaseFilename!: string;
    installDeleteFiles!: string[];
    excludedInstallerFiles!: string;
}
