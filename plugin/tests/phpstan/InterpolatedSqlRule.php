<?php
/**
 * PHPStan rule: SQL handed to `$wpdb` never interpolates a value outside
 * `$wpdb->prepare()` placeholders.
 *
 * Checks the first argument of `$wpdb->query()`, `get_var()`, `get_col()`,
 * `get_row()`, `get_results()` and `prepare()`. A call whose whole SQL is a
 * `$wpdb->prepare()` call passes (that call is checked itself). Otherwise every
 * part interpolated or concatenated into the SQL must be one of:
 *
 * - an integer, or a constant scalar (a class constant, a literal);
 * - a `$wpdb` property (core table names, `$wpdb->prefix`);
 * - a variable, method or function named `table` or ending in `_table`: the
 *   plugin's table names, which are `$wpdb->prefix` plus a constant;
 * - a method whose name ends in `_sql`: a condition builder that uses
 *   `$wpdb->prepare()` itself, reviewed where it is defined (not functions:
 *   core's `esc_sql()` protects nothing outside quotes);
 * - inside `prepare()` only, a variable named `placeholders` or ending in
 *   `_placeholders`: the `%d` lists of `IN (…)` clauses.
 *
 * Anything else is reported, once per call, on the line where its SQL
 * starts. SQL assembled from reviewed fragments (the collection query, the
 * visibility rule) carries an inline `@phpstan-ignore wpdb.interpolatedSql`
 * with the reason on the line before.
 *
 * @package WpUpload\Companion
 */

namespace WpUpload\Companion\Tests\PHPStan;

use PhpParser\Node;
use PhpParser\Node\Expr;
use PhpParser\Node\Identifier;
use PhpParser\Node\InterpolatedStringPart;
use PhpParser\Node\Name;
use PhpParser\Node\Scalar;
use PHPStan\Analyser\Scope;
use PHPStan\Rules\IdentifierRuleError;
use PHPStan\Rules\Rule;
use PHPStan\Rules\RuleErrorBuilder;

/**
 * @implements Rule<Expr\MethodCall>
 */
final class InterpolatedSqlRule implements Rule {

	private const QUERY_METHODS = array( 'query', 'get_var', 'get_col', 'get_row', 'get_results', 'prepare' );

	public function getNodeType(): string {
		return Expr\MethodCall::class;
	}

	/**
	 * @return list<IdentifierRuleError>
	 */
	public function processNode( Node $node, Scope $scope ): array {
		if ( ! $node->var instanceof Expr\Variable || 'wpdb' !== $node->var->name ) {
			return array();
		}
		if ( ! $node->name instanceof Identifier ) {
			return array();
		}
		$method = $node->name->toLowerString();
		if ( ! in_array( $method, self::QUERY_METHODS, true ) ) {
			return array();
		}
		$args = $node->getArgs();
		if ( array() === $args ) {
			return array();
		}
		$sql = $args[0]->value;
		if ( 'prepare' !== $method && self::is_prepare_call( $sql ) ) {
			return array();
		}

		$untrusted = array();
		foreach ( self::dynamic_parts( $sql ) as $part ) {
			if ( ! self::is_trusted( $part, $scope, 'prepare' === $method ) ) {
				$untrusted[] = self::describe( $part );
			}
		}
		if ( array() === $untrusted ) {
			return array();
		}
		return array(
			RuleErrorBuilder::message(
				sprintf(
					'SQL passed to $wpdb->%s() interpolates %s outside $wpdb->prepare() placeholders.',
					$method,
					implode( ', ', array_unique( $untrusted ) )
				)
			)
				->identifier( 'wpdb.interpolatedSql' )
				->line( $sql->getStartLine() )
				->build(),
		);
	}

	private static function is_prepare_call( Expr $expr ): bool {
		return $expr instanceof Expr\MethodCall
			&& $expr->var instanceof Expr\Variable
			&& 'wpdb' === $expr->var->name
			&& $expr->name instanceof Identifier
			&& 'prepare' === $expr->name->toLowerString();
	}

	/**
	 * The parts of an SQL expression that aren't literal text.
	 *
	 * @return list<Expr>
	 */
	private static function dynamic_parts( Expr $expr ): array {
		if ( $expr instanceof Scalar\String_ ) {
			return array();
		}
		if ( $expr instanceof Expr\BinaryOp\Concat ) {
			return array_merge( self::dynamic_parts( $expr->left ), self::dynamic_parts( $expr->right ) );
		}
		if ( $expr instanceof Scalar\InterpolatedString ) {
			$parts = array();
			foreach ( $expr->parts as $part ) {
				if ( ! $part instanceof InterpolatedStringPart ) {
					$parts = array_merge( $parts, self::dynamic_parts( $part ) );
				}
			}
			return $parts;
		}
		return array( $expr );
	}

	private static function is_trusted( Expr $expr, Scope $scope, bool $in_prepare ): bool {
		$type = $scope->getType( $expr );
		if ( $type->isInteger()->yes() || $type->isConstantScalarValue()->yes() ) {
			return true;
		}
		if ( $expr instanceof Expr\PropertyFetch && $expr->var instanceof Expr\Variable && 'wpdb' === $expr->var->name ) {
			return true;
		}
		$name = self::name_of( $expr );
		if ( null === $name ) {
			return false;
		}
		if ( 'table' === $name || str_ends_with( $name, '_table' ) ) {
			return true;
		}
		if ( ( $expr instanceof Expr\MethodCall || $expr instanceof Expr\StaticCall ) && str_ends_with( $name, '_sql' ) ) {
			return true;
		}
		return $in_prepare && $expr instanceof Expr\Variable
			&& ( 'placeholders' === $name || str_ends_with( $name, '_placeholders' ) );
	}

	/**
	 * The lowercase name of a variable, method or function, or null.
	 */
	private static function name_of( Expr $expr ): ?string {
		if ( $expr instanceof Expr\Variable && is_string( $expr->name ) ) {
			return strtolower( $expr->name );
		}
		if ( ( $expr instanceof Expr\MethodCall || $expr instanceof Expr\StaticCall ) && $expr->name instanceof Identifier ) {
			return $expr->name->toLowerString();
		}
		if ( $expr instanceof Expr\FuncCall && $expr->name instanceof Name ) {
			return strtolower( $expr->name->getLast() );
		}
		return null;
	}

	private static function describe( Expr $expr ): string {
		$name = self::name_of( $expr );
		if ( $expr instanceof Expr\Variable && null !== $name ) {
			return '$' . $name;
		}
		if ( null !== $name ) {
			return $name . '()';
		}
		return 'an expression';
	}
}
