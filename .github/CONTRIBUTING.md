## How to contribute

#### **Did you find a bug?**

* **Do not open up a GitHub issue if the bug is a security vulnerability**, and instead to refer to our [security policy](https://github.com/CnCNet/cncnet-yr-client-package/blob/develop/SECURITY.md).

* **Ensure the bug was not already reported** by searching on GitHub under [Issues](https://github.com/CnCNet/cncnet-yr-client-package/issues).

* If you're unable to find an open issue addressing the problem, [open a new one](https://github.com/CnCNet/cncnet-yr-client-package/issues/new). Be sure to use our templates to help you submit an issue, please include as much relevant information as possible.

#### **Did you fix a bug?**

* Open a new GitHub pull request linked to the issue (or create an issue first and then link it).

* Ensure the PR description clearly describes the problem and solution and ensure it is linked to an issue.

#### **Did you change a string table (CSF)?**

The game reads string tables in the binary `.csf` format, but this repository stores all
of them as readable `.csf.ini` files. The `.csf` files are generated from these sources
during the build and are **not** committed. Edit the `.csf.ini` files instead.

CSF source files are stored in:

| Path | Purpose |
| --- | --- |
| `Game-Assets/cncnet.pack/` | English CSF sources, such as `stringtableNN.csf.ini`. |
| `ClientFiles/Resources/Translations/<language>/` | Translation CSF sources, such as `stringtableNN.csf.ini`, `ra2.csf.ini`, and `ra2md.csf.ini`. |

A user can use [Ra2CsfToolsGUI](https://github.com/SadPencil/Ra2CsfToolsGUI) to convert between CSF and INI formats. This repo uses [Ra2CsfFileCLI](https://github.com/SadPencil/Ra2CsfFileCLI) to headlessly convert between CSF and INI formats.

Please follow these rules:

1. `stringtable00` is reserved for Ares and Phobos strings. `stringtable01` is reserved for yrpp-spawner strings. For those string tables, a translation file may contain **more** labels than the English file because Ares, Phobos, and yrpp-spawner have the default English text as a fallback. Do not remove labels that exist only in a translation file.
2.  `stringtable02` is used for CnCNet YR buildings and units. For string table `stringtable02` and above, the English file and each translation file with the same number must contain exactly the same labels. If a PR adds, removes, or renames a label in the English file, update every matching translation file in the same PR. Add new labels with the English text as a placeholder until a translator provides the translation.
3. Review the `.ini` diff in your PR. Since the source is text, GitHub displays a readable diff and no separate CSF diff needs to be attached.

CI check for these rules is not implemented yet. Reviewers are responsible for checking it.

All CnCNet projects including this one are contributed to on a volunteer effort.

Thanks!
